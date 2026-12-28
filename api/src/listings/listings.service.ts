import { BadRequestException, Injectable } from '@nestjs/common';
import { ListingStatus, Section } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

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

@Injectable()
export class ListingsService {
  constructor(private prisma: PrismaService) {}

  governorates() {
    return this.prisma.governorate.findMany({ orderBy: { nameAr: 'asc' } });
  }

  async create(sellerId: string, body: any) {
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

    return this.prisma.listing.create({
      data: {
        sellerId,
        section,
        title,
        description,
        price,
        priceUnit: PRICE_UNITS[section],
        governorateId: governorate.id,
        categoryId,
        status: ListingStatus.pending_review,
      },
    });
  }

  async browse(query: any) {
    const where: any = { status: ListingStatus.active };
    if (query.section) where.section = query.section;
    if (query.governorateId) where.governorateId = query.governorateId;
    return this.prisma.listing.findMany({
      where,
      orderBy: { price: 'asc' },
      take: 50,
      include: { governorate: true, images: true },
    });
  }
}
