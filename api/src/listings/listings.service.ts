import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus, Section } from '@prisma/client';
import { randomUUID } from 'crypto';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import {
  CONTACT_LEAK_REVIEW_MESSAGE_AR,
  evaluateContactText,
  evaluateListingContactLeak,
} from '../core/contact-leak.policy.js';
import { normalizeArabicText } from '../core/arabic-text.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  evaluateImageLimits,
  IMAGE_TOO_LARGE_MESSAGE_AR,
  MAX_IMAGE_BYTES,
  resolveImageExt,
} from './image-content.policy.js';
import {
  isAtListingDailyLimit,
  LISTING_DESCRIPTION_TOO_LONG_MESSAGE_AR,
  LISTING_PRICE_TOO_HIGH_MESSAGE_AR,
  LISTING_RATE_LIMIT_MESSAGE_AR,
  LISTING_TITLE_TOO_LONG_MESSAGE_AR,
  listingWindowStart,
  MAX_DESCRIPTION_LENGTH,
  MAX_LISTING_PRICE,
  MAX_TITLE_LENGTH,
  textLength,
} from './listing-creation.policy.js';
import { StorageService } from '../storage/storage.service.js';
import {
  DUPLICATE_REVIEW_MESSAGE_AR,
  evaluateDuplicateListing,
} from './duplicate.policy.js';
import {
  computeImageFingerprint,
  evaluateStolenPhoto,
  STOLEN_PHOTO_REVIEW_MESSAGE_AR,
} from './stolen-photo.policy.js';
import { evaluateListingPrice } from './suspicious-price.policy.js';
import {
  browsePageMeta,
  parseBrowsePagination,
} from './browse-pagination.policy.js';
import {
  isAlreadyDeactivated,
  LISTING_DEACTIVATE_NOT_FOUND_MESSAGE_AR,
  LISTING_DEACTIVATE_NOT_OWNER_MESSAGE_AR,
  listingDeactivationBlockMessage,
} from './listing-deactivation.policy.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import {
  isListingDetailId,
  LISTING_DETAIL_NOT_FOUND_MESSAGE_AR,
  listingDetailItem,
  publicListingWhere,
} from './listing-detail.policy.js';
import {
  browseOrderBy,
  escapeBrowseSearchText,
  parseBrowseFilters,
} from './browse-filters.policy.js';
import {
  myListingItem,
  myListingsWhere,
  parseMyListingsStatus,
} from './my-listings.policy.js';

const SECTIONS = ['tourism', 'farm', 'market'];
const PRICE_UNITS: Record<string, string> = {
  tourism: 'trip',
  farm: 'night',
  market: 'product',
};
const DEFAULT_CATEGORY_NAMES: Record<string, string> = {
  tourism: 'رحلات سياحية',
  farm: 'مزارع وشاليهات',
  market: 'منتجات عامة',
};

/** T46: normalized search columns are internal, never in API responses. */
function withoutSearchColumns<T extends Record<string, any>>(row: T) {
  const {
    titleNormalized: _titleNormalized,
    descriptionNormalized: _descriptionNormalized,
    ...rest
  } = row;
  return rest;
}

export interface UploadedImageFile {
  mimetype: string;
  size: number;
  originalname: string;
  buffer: Buffer;
}

@Injectable()
export class ListingsService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
  ) {}

  governorates() {
    return this.prisma.governorate.findMany({ orderBy: { nameAr: 'asc' } });
  }

  async create(sellerId: string, body: any, now: Date = new Date()) {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { isActive: true },
    });
    if (seller && !seller.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const section = body?.section as Section;
    if (!SECTIONS.includes(section)) {
      throw new BadRequestException('Section not available yet');
    }
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description =
      typeof body.description === 'string' ? body.description.trim() : '';
    const price = Number(body.price);
    if (title.length < 3) throw new BadRequestException('Title is required');
    if (description.length < 10) {
      throw new BadRequestException('Description is too short');
    }
    // T56: bounded text/price (spam + storage guard), Arabic 400.
    if (textLength(title) > MAX_TITLE_LENGTH) {
      throw new BadRequestException(LISTING_TITLE_TOO_LONG_MESSAGE_AR);
    }
    if (textLength(description) > MAX_DESCRIPTION_LENGTH) {
      throw new BadRequestException(
        LISTING_DESCRIPTION_TOO_LONG_MESSAGE_AR,
      );
    }
    if (!Number.isFinite(price) || price <= 0) {
      throw new BadRequestException('Price must be greater than zero');
    }
    if (price > MAX_LISTING_PRICE) {
      throw new BadRequestException(LISTING_PRICE_TOO_HIGH_MESSAGE_AR);
    }
    if (!body.governorateId) {
      throw new BadRequestException('Governorate is required');
    }
    const governorate = await this.prisma.governorate.findUnique({
      where: { id: String(body.governorateId) },
    });
    if (!governorate) throw new BadRequestException('Unknown governorate');

    // T56: daily creation cap under a per-seller advisory lock.
    // Count + category + checks + create share ONE transaction, so
    // a refused flood writes zero rows (no orphan category either)
    // and parallel creates cannot both slip past the cap.
    const { created, contactCheck, duplicateCheck, priceCheck } =
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'listing-create:' + sellerId}))`;
        const listingsToday = await tx.listing.count({
          where: {
            sellerId,
            createdAt: { gt: listingWindowStart(now) },
          },
        });
        if (isAtListingDailyLimit(listingsToday)) {
          throw new HttpException(LISTING_RATE_LIMIT_MESSAGE_AR, 429);
        }
        let categoryId: string | undefined = body.categoryId
          ? String(body.categoryId)
          : undefined;
        if (!categoryId) {
          let category = await tx.category.findFirst({
            where: { section },
          });
          if (!category) {
            category = await tx.category.create({
              data: {
                section,
                nameAr: DEFAULT_CATEGORY_NAMES[section] ?? section,
              },
            });
          }
          categoryId = category.id;
        }

        const comparables = await tx.listing.findMany({
          where: {
            section,
            categoryId,
            status: ListingStatus.active,
            seller: { isActive: true },
          },
          select: { price: true },
        });
        const priceCheck = evaluateListingPrice(
          price,
          comparables.map((c) => Number(c.price)),
        );

        // T41: duplicate flood guard — same seller, same section+category,
        // active or pending_review original with normalized-equal title or
        // near-identical description holds the new listing for admin review.
        const duplicateCandidates = await tx.listing.findMany({
          where: {
            sellerId,
            section,
            categoryId,
            status: { in: [ListingStatus.active, ListingStatus.pending_review] },
          },
          select: { id: true, title: true, description: true },
        });
        const duplicateCheck = evaluateDuplicateListing(
          title,
          description,
          duplicateCandidates,
        );
        // T42: off-platform contact leak in title/description holds the
        // listing pending_review (hidden from browse), same queue pattern.
        const contactCheck = evaluateListingContactLeak(title, description);
        const held =
          contactCheck.flagged || duplicateCheck.flagged || priceCheck.flagged;

        const created = await tx.listing.create({
          data: {
            sellerId,
            section,
            title,
            description,
            // T46: folded copies browse search matches against (same
            // normalizeArabicText as q). No title/description edit path
            // exists; a future one must update these with the text.
            titleNormalized: normalizeArabicText(title),
            descriptionNormalized: normalizeArabicText(description),
            price,
            priceUnit: PRICE_UNITS[section],
            governorateId: governorate.id,
            categoryId,
            status: held ? ListingStatus.pending_review : ListingStatus.active,
            riskScore: Math.max(
              priceCheck.riskScore,
              duplicateCheck.riskScore,
              contactCheck.riskScore,
            ),
            duplicateOfId: duplicateCheck.matchedListingId,
            duplicateReason: duplicateCheck.reason,
            contactLeakType: contactCheck.type,
            contactLeakSnippet: contactCheck.snippet,
          },
        });
      return { created, contactCheck, duplicateCheck, priceCheck };
    });

    return {
      ...withoutSearchColumns(created),
      reviewMessage: contactCheck.flagged
        ? CONTACT_LEAK_REVIEW_MESSAGE_AR
        : duplicateCheck.flagged
          ? DUPLICATE_REVIEW_MESSAGE_AR
          : priceCheck.reviewMessageAr,
      contactCheck: {
        flagged: contactCheck.flagged,
        type: contactCheck.type,
        snippet: contactCheck.snippet,
        field: contactCheck.field,
      },
      duplicateCheck: {
        flagged: duplicateCheck.flagged,
        matchedListingId: duplicateCheck.matchedListingId,
        reason: duplicateCheck.reason,
        descriptionSimilarity: duplicateCheck.descriptionSimilarity,
      },
      priceCheck: {
        flagged: priceCheck.flagged,
        comparablesCount: priceCheck.comparablesCount,
        median: priceCheck.median,
        threshold: priceCheck.threshold,
        ratio: priceCheck.ratio,
      },
    };
  }

  /**
   * T40: narrowest owner-only price edit for an active approved listing.
   * Reuses the exact T39 suspicious-price policy/queue: a cut below 40% of
   * the section+category median (comparables = other active listings,
   * excluding self) is held in pending_review and hidden from browse until
   * admin resolve. Normal cuts and increases stay active. No-change is a
   * no-op with no audit row.
   */
  async updatePrice(sellerId: string, listingId: string, body: any): Promise<any> {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { isActive: true },
    });
    if (seller && !seller.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.sellerId !== sellerId) {
      throw new ForbiddenException('Only the owner can edit this listing');
    }
    if (listing.status !== ListingStatus.active) {
      throw new BadRequestException('Only active listings can be price-edited');
    }
    const newPrice = Number(body?.price);
    if (!Number.isFinite(newPrice) || newPrice <= 0) {
      throw new BadRequestException('Price must be greater than zero');
    }
    const oldPrice = Number(listing.price);
    if (newPrice === oldPrice) {
      return {
        ...withoutSearchColumns(listing),
        price: oldPrice,
        previousPrice:
          listing.previousPrice == null ? null : Number(listing.previousPrice),
        reviewMessage: null,
        priceCheck: { flagged: false, unchanged: true },
      };
    }

    const comparables = await this.prisma.listing.findMany({
      where: {
        id: { not: listing.id },
        section: listing.section,
        categoryId: listing.categoryId,
        status: ListingStatus.active,
        seller: { isActive: true },
      },
      select: { price: true },
    });
    const evaluated = evaluateListingPrice(
      newPrice,
      comparables.map((c) => Number(c.price)),
    );
    // Increases never hold: only a cut below the threshold is suspicious.
    const priceCheck =
      newPrice >= oldPrice
        ? {
            ...evaluated,
            flagged: false,
            riskScore: 0,
            nextStatus: ListingStatus.active,
          }
        : evaluated;

    // T42: no title/description edit path exists; the price-edit path
    // re-evaluates the stored title/description so a legacy active
    // listing carrying contact details is held on its next price change.
    const evaluatedContact = evaluateListingContactLeak(
      listing.title,
      listing.description,
    );
    // An admin-approved contact text must not re-hold on every price
    // change (text cannot change: no title/description edit path; a
    // future text edit must reset contactLeakApproved).
    const contactCheck =
      evaluatedContact.flagged && listing.contactLeakApproved
        ? { ...evaluatedContact, flagged: false, type: null, snippet: null, field: null, riskScore: 0 }
        : evaluatedContact;
    const held = contactCheck.flagged || priceCheck.flagged;

    const updated = await this.prisma.listing.update({
      where: { id: listing.id },
      data: {
        price: newPrice,
        previousPrice: priceCheck.flagged ? oldPrice : null,
        status: held ? ListingStatus.pending_review : ListingStatus.active,
        riskScore: Math.max(priceCheck.riskScore, contactCheck.riskScore),
        contactLeakType: contactCheck.type,
        contactLeakSnippet: contactCheck.snippet,
      },
    });

    return {
      ...withoutSearchColumns(updated),
      price: Number(updated.price),
      previousPrice:
        updated.previousPrice == null ? null : Number(updated.previousPrice),
      reviewMessage: contactCheck.flagged
        ? CONTACT_LEAK_REVIEW_MESSAGE_AR
        : priceCheck.flagged
          ? priceCheck.reviewMessageAr
          : null,
      contactCheck: {
        flagged: contactCheck.flagged,
        type: contactCheck.type,
        snippet: contactCheck.snippet,
        field: contactCheck.field,
      },
      priceCheck: {
        flagged: priceCheck.flagged,
        comparablesCount: priceCheck.comparablesCount,
        median: priceCheck.median,
        threshold: priceCheck.threshold,
        ratio: priceCheck.ratio,
        oldPrice,
        newPrice,
      },
    };
  }

  async uploadImage(
    sellerId: string,
    listingId: string,
    file?: UploadedImageFile,
    ocrText?: string,
  ) {
    // T43: banned sellers cannot upload (same gate as create/price edit).
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { isActive: true },
    });
    if (seller && !seller.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.sellerId !== sellerId) {
      throw new ForbiddenException('Only the listing owner can upload images');
    }
    if (
      listing.status !== ListingStatus.active &&
      listing.status !== ListingStatus.pending_review
    ) {
      throw new BadRequestException(
        'Images can only be uploaded to active or pending listings',
      );
    }
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Image file is required');
    }
    // T79: byte-size cap first (cheap), before sniffing/decoding.
    if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException(IMAGE_TOO_LARGE_MESSAGE_AR);
    }
    // T73: declared MIME is attacker-controlled; the bytes must sniff
    // as JPEG/PNG/WebP and match the declared type before any write.
    const ext = resolveImageExt(file.mimetype, file.buffer);
    if (!ext) {
      throw new BadRequestException('Only JPEG, PNG, and WebP images are allowed');
    }
    // T79: dimension/pixel caps from the header, before contact scan,
    // fingerprinting or any storage write (decompression-bomb gate).
    const limits = evaluateImageLimits(ext, file.buffer, file.size);
    if (!limits.ok) {
      throw new BadRequestException(limits.messageAr);
    }

    // Inspect filename, optional OCR text, and embedded ASCII metadata/chunks for phone numbers or links.
    const embeddedText = file.buffer.toString('latin1');
    const combined = `${file.originalname ?? ''} ${ocrText ?? ''} ${embeddedText}`;
    if (evaluateContactText(combined, { bareDomains: false }).flagged) {
      throw new BadRequestException(
        'Images containing phone numbers or links are blocked',
      );
    }

    const phash = computeImageFingerprint(file.buffer);

    // T43: exact fingerprint already used by a different seller's
    // active/pending listing holds this listing for admin review.
    // A fingerprint an admin already approved on THIS listing passes.
    const [matches, approvedBefore] = await Promise.all([
      this.prisma.listingImage.findMany({
        where: {
          phash,
          // Flagged copies and admin-approved copies are not originals:
          // they must not flag the true owner's later reuse.
          stolenOfId: null,
          stolenApproved: false,
          listing: {
            id: { not: listingId },
            sellerId: { not: sellerId },
            status: {
              in: [ListingStatus.active, ListingStatus.pending_review],
            },
          },
        },
        orderBy: { createdAt: 'asc' },
        include: {
          listing: {
            select: { id: true, sellerId: true, status: true, createdAt: true },
          },
        },
      }),
      this.prisma.listingImage.findFirst({
        where: { listingId, phash, stolenApproved: true },
        select: { id: true },
      }),
    ]);
    const stolenCheck = approvedBefore
      ? { flagged: false, originalListingId: null, riskScore: 0 }
      : evaluateStolenPhoto(
          sellerId,
          listingId,
          matches.map((m: any) => ({
            listingId: m.listing.id,
            sellerId: m.listing.sellerId,
            status: m.listing.status,
            createdAt: m.listing.createdAt,
          })),
        );

    const filename = `${randomUUID()}.${ext}`;
    const contentType =
      ext === 'jpg'
        ? 'image/jpeg'
        : ext === 'png'
          ? 'image/png'
          : 'image/webp';
    const stored = await this.storage.uploadListingImage({
      buffer: file.buffer,
      filename,
      contentType,
    });

    const existingCount = await this.prisma.listingImage.count({
      where: { listingId },
    });
    // The image is stored even when flagged: it is the admin's evidence,
    // and the listing is hidden from browse while held.
    const image = await this.prisma.listingImage.create({
      data: {
        listingId,
        url: stored.url,
        phash,
        ocrText: ocrText?.trim() || null,
        sort: existingCount,
        stolenOfId: stolenCheck.flagged
          ? stolenCheck.originalListingId
          : null,
      },
    });

    let listingStatus: ListingStatus = listing.status;
    if (stolenCheck.flagged) {
      // Conditional hold: never resurrect a listing an admin rejected
      // or archived while this upload was in flight.
      const held = await this.prisma.listing.updateMany({
        where: {
          id: listing.id,
          status: {
            in: [ListingStatus.active, ListingStatus.pending_review],
          },
        },
        data: {
          status: ListingStatus.pending_review,
          riskScore: Math.max(listing.riskScore, stolenCheck.riskScore),
          stolenPhotoOfId: stolenCheck.originalListingId,
          stolenPhotoPhash: phash,
        },
      });
      listingStatus =
        held.count > 0
          ? ListingStatus.pending_review
          : ((await this.prisma.listing.findUnique({
              where: { id: listing.id },
              select: { status: true },
            }))?.status ?? listing.status);
    }

    // Evidence (which original listing matched) stays admin-only.
    const { stolenOfId: _stolenOfId, ...publicImage } = image as any;
    return {
      ...publicImage,
      listingStatus,
      reviewMessage: stolenCheck.flagged
        ? STOLEN_PHOTO_REVIEW_MESSAGE_AR
        : null,
      // No original listing id/fingerprint evidence to the seller;
      // that stays in the admin queue.
      stolenPhotoCheck: { flagged: stolenCheck.flagged },
    };
  }

  /**
   * T81: owner deactivates/deletes own listing (soft delete:
   * status 'deactivated' + deletedAt). Hidden from browse/search
   * (active+deletedAt predicate above) and favorites (T57 policy).
   * Non-owner 403, banned/deleted owner 403, blocked Arabic 409
   * while paid/active bookings or an open dispute exist (policy).
   * Idempotent: a repeat keeps the original deletedAt. The listing
   * row is locked FOR UPDATE so a booking cannot slip in between
   * the blocker check and the status flip.
   */
  async deactivate(sellerId: string, listingId: string, now: Date = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM listings WHERE id = ${listingId}::uuid FOR UPDATE`;
      const seller = await tx.user.findUnique({
        where: { id: sellerId },
        select: { isActive: true, deletedAt: true },
      });
      if (seller?.deletedAt) {
        throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
      }
      if (seller && !seller.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      const listing = await tx.listing.findUnique({
        where: { id: listingId },
      });
      if (!listing) {
        throw new NotFoundException(LISTING_DEACTIVATE_NOT_FOUND_MESSAGE_AR);
      }
      if (listing.sellerId !== sellerId) {
        throw new ForbiddenException(LISTING_DEACTIVATE_NOT_OWNER_MESSAGE_AR);
      }
      if (isAlreadyDeactivated(listing)) {
        return {
          id: listing.id,
          status: listing.status,
          deactivated: true,
          alreadyDeactivated: true,
          deletedAt: listing.deletedAt,
        };
      }
      const bookings = await tx.booking.findMany({
        where: {
          listingId,
          status: {
            in: ['pending_payment', 'confirmed', 'in_progress', 'disputed'],
          },
        },
        select: { status: true, payments: { select: { status: true } } },
      });
      const blockMessage = listingDeactivationBlockMessage(bookings as any);
      if (blockMessage) {
        throw new ConflictException(blockMessage);
      }
      const updated = await tx.listing.update({
        where: { id: listing.id },
        data: { status: ListingStatus.deactivated, deletedAt: now },
      });
      return {
        id: updated.id,
        status: updated.status,
        deactivated: true,
        alreadyDeactivated: false,
        deletedAt: updated.deletedAt,
      };
    });
  }

  /**
   * T87 owner listings inbox: ALL of my listings in every status
   * (including deactivated, with deletedAt), newest first (id
   * tie-break), bounded pagination reusing the T44 parser and an
   * optional validated ?status= filter. Banned/deleted seller
   * gets Arabic 403. Internal moderation/search columns are never
   * selected (explicit select + policy allowlist).
   */
  async mine(sellerId: string, query: any = {}) {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { isActive: true, deletedAt: true },
    });
    if (seller?.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (!seller || !seller.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const pagination = parseBrowsePagination(query);
    const status = parseMyListingsStatus(query);
    const where = myListingsWhere(sellerId, status);
    const [total, rows] = await Promise.all([
      this.prisma.listing.count({ where }),
      this.prisma.listing.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.limit,
        select: {
          id: true,
          section: true,
          title: true,
          description: true,
          price: true,
          previousPrice: true,
          priceUnit: true,
          currency: true,
          status: true,
          isVerified: true,
          locationText: true,
          latitude: true,
          longitude: true,
          expiresAt: true,
          createdAt: true,
          updatedAt: true,
          deletedAt: true,
          governorate: {
            select: { id: true, nameAr: true, nameEn: true },
          },
          category: { select: { id: true, section: true, nameAr: true } },
          images: {
            orderBy: [{ sort: 'asc' }, { id: 'asc' }],
            select: { id: true, url: true, sort: true },
          },
        },
      }),
    ]);
    return {
      items: rows.map((row: any) => myListingItem(row)),
      ...browsePageMeta(pagination, total),
    };
  }

  /**
   * T86 public listing detail: only active + not deleted +
   * seller active/not deleted; anything else (including a
   * malformed id) is the same Arabic 404. Images, governorate,
   * section and the seller verified flag included; seller phone
   * and internal columns never leave (policy allowlist).
   */
  async detail(id: string) {
    if (!isListingDetailId(id)) {
      throw new NotFoundException(LISTING_DETAIL_NOT_FOUND_MESSAGE_AR);
    }
    const row = await this.prisma.listing.findFirst({
      where: publicListingWhere(id),
      include: {
        governorate: true,
        category: true,
        images: { orderBy: { sort: 'asc' } },
        seller: { select: { id: true, fullName: true, kycStatus: true } },
      },
    });
    if (!row) {
      throw new NotFoundException(LISTING_DETAIL_NOT_FOUND_MESSAGE_AR);
    }
    return listingDetailItem(row);
  }

  async browse(query: any) {
    const pagination = parseBrowsePagination(query);
    const filters = parseBrowseFilters(query);
    const where: any = {
      status: ListingStatus.active,
      // T81/T83: deactivated (soft-deleted) listings and listings of
      // deleted sellers never surface in browse or search (same where).
      deletedAt: null,
      // T47 trust filter: verifiedOnly narrows the same seller relation
      // to KYC-verified sellers; banned (inactive) sellers stay excluded
      // in every mode, and the same where feeds count + findMany.
      seller: filters.verifiedOnly
        ? { isActive: true, deletedAt: null, kycStatus: 'verified' }
        : { isActive: true, deletedAt: null },
    };
    if (query?.section !== undefined) {
      if (!SECTIONS.includes(query.section)) {
        throw new BadRequestException('القسم غير متاح بعد');
      }
      where.section = query.section;
    }
    if (query?.governorateId !== undefined) {
      if (
        typeof query.governorateId !== 'string' ||
        query.governorateId.trim().length === 0
      ) {
        throw new BadRequestException('المحافظة غير صالحة');
      }
      where.governorateId = query.governorateId;
    }
    if (filters.q !== undefined) {
      // T45 text search over title + description; T46 folds q with the
      // same normalizeArabicText used for the stored titleNormalized /
      // descriptionNormalized columns (أحمد=احمد, مزرعة=مزرعه, على=علي,
      // diacritics/tatweel ignored). Separate columns keep T45 field
      // semantics: no match can span the title/description boundary.
      // Same where feeds count and findMany, so total/totalPages/hasMore
      // are computed after search + price filters, active-only as before.
      const normalizedQ = normalizeArabicText(filters.q);
      if (normalizedQ.length === 0) {
        // q was only diacritics/tatweel: supplied search, no matches —
        // never silently widen to every listing.
        where.id = { in: [] };
      } else {
        const needle = escapeBrowseSearchText(normalizedQ);
        where.OR = [
          { titleNormalized: { contains: needle, mode: 'insensitive' } },
          {
            descriptionNormalized: {
              contains: needle,
              mode: 'insensitive',
            },
          },
        ];
      }
    }
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
      where.price = {
        ...(filters.minPrice !== undefined
          ? { gte: filters.minPrice }
          : {}),
        ...(filters.maxPrice !== undefined
          ? { lte: filters.maxPrice }
          : {}),
      };
    }
    const [total, items] = await Promise.all([
      this.prisma.listing.count({ where }),
      this.prisma.listing.findMany({
        where,
        // T47: default cheapest-first (comparison hub, unchanged);
        // explicit newest/price_desc only via the policy allowlist,
        // always with deterministic id tie-breaks across pages.
        orderBy: browseOrderBy(filters.sort),
        skip: pagination.skip,
        take: pagination.limit,
        include: { governorate: true, images: { orderBy: { sort: 'asc' } } },
      }),
    ]);
    return {
      items: items.map((item) => withoutSearchColumns(item)),
      ...browsePageMeta(pagination, total),
    };
  }
}
