import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus, Section } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import {
  CONTACT_LEAK_REVIEW_MESSAGE_AR,
  evaluateContactText,
  evaluateListingContactLeak,
} from '../core/contact-leak.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import {
  DUPLICATE_REVIEW_MESSAGE_AR,
  evaluateDuplicateListing,
} from './duplicate.policy.js';
import { evaluateListingPrice } from './suspicious-price.policy.js';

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
const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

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

  async create(sellerId: string, body: any) {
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
    if (!Number.isFinite(price) || price <= 0) {
      throw new BadRequestException('Price must be greater than zero');
    }
    if (!body.governorateId) {
      throw new BadRequestException('Governorate is required');
    }
    const governorate = await this.prisma.governorate.findUnique({
      where: { id: String(body.governorateId) },
    });
    if (!governorate) throw new BadRequestException('Unknown governorate');

    let categoryId: string | undefined = body.categoryId
      ? String(body.categoryId)
      : undefined;
    if (!categoryId) {
      let category = await this.prisma.category.findFirst({
        where: { section },
      });
      if (!category) {
        category = await this.prisma.category.create({
          data: {
            section,
            nameAr: DEFAULT_CATEGORY_NAMES[section] ?? section,
          },
        });
      }
      categoryId = category.id;
    }

    const comparables = await this.prisma.listing.findMany({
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
    const duplicateCandidates = await this.prisma.listing.findMany({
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

    const created = await this.prisma.listing.create({
      data: {
        sellerId,
        section,
        title,
        description,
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

    return {
      ...created,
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
        ...listing,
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
      ...updated,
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
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (listing.sellerId !== sellerId) {
      throw new ForbiddenException('Only the listing owner can upload images');
    }
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Image file is required');
    }
    let ext = ALLOWED_MIME_EXT[file.mimetype];
    if (!ext && file.mimetype === 'application/octet-stream') {
      const b = file.buffer;
      if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
        ext = 'jpg';
      } else if (
        b.length >= 4 &&
        b[0] === 0x89 &&
        b[1] === 0x50 &&
        b[2] === 0x4e &&
        b[3] === 0x47
      ) {
        ext = 'png';
      } else if (
        b.length >= 12 &&
        b.subarray(0, 4).toString('ascii') === 'RIFF' &&
        b.subarray(8, 12).toString('ascii') === 'WEBP'
      ) {
        ext = 'webp';
      }
    }
    if (!ext) {
      throw new BadRequestException('Only JPEG, PNG, and WebP images are allowed');
    }
    if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Image exceeds 5MB limit');
    }

    // Inspect filename, optional OCR text, and embedded ASCII metadata/chunks for phone numbers or links.
    const embeddedText = file.buffer.toString('latin1');
    const combined = `${file.originalname ?? ''} ${ocrText ?? ''} ${embeddedText}`;
    if (evaluateContactText(combined, { bareDomains: false }).flagged) {
      throw new BadRequestException(
        'Images containing phone numbers or links are blocked',
      );
    }

    const phash = createHash('sha256')
      .update(file.buffer)
      .digest('hex')
      .slice(0, 16);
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
    return this.prisma.listingImage.create({
      data: {
        listingId,
        url: stored.url,
        phash,
        ocrText: ocrText?.trim() || null,
        sort: existingCount,
      },
    });
  }

  async browse(query: any) {
    const where: any = {
      status: ListingStatus.active,
      seller: { isActive: true },
    };
    if (query.section) where.section = query.section;
    if (query.governorateId) where.governorateId = query.governorateId;
    return this.prisma.listing.findMany({
      where,
      orderBy: { price: 'asc' },
      take: 50,
      include: { governorate: true, images: { orderBy: { sort: 'asc' } } },
    });
  }
}
