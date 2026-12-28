import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus, Section } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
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
const BLOCKED_CONTACT_PATTERN = /(\+?962|07)\d{8}|https?:\/\/|www\./i;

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
        status: priceCheck.nextStatus,
        riskScore: priceCheck.riskScore,
      },
    });

    return {
      ...created,
      reviewMessage: priceCheck.reviewMessageAr,
      priceCheck: {
        flagged: priceCheck.flagged,
        comparablesCount: priceCheck.comparablesCount,
        median: priceCheck.median,
        threshold: priceCheck.threshold,
        ratio: priceCheck.ratio,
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
    if (BLOCKED_CONTACT_PATTERN.test(combined)) {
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
