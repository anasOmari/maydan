import { BadRequestException, Injectable } from '@nestjs/common';
import { ListingStatus, Section } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class ListingsService {
    constructor(private prisma: PrismaService) { }

    async create(sellerId: string, body: any) {
        const section = body.section as Section;
        if (!['tourism', 'farm', 'market'].includes(section)) {
            throw new BadRequestException('Section not available yet');
        }
        return this.prisma.listing.create({
            data: {
                sellerId,
                section,
                title: body.title,
                description: body.description,
                price: body.price,
                priceUnit: body.priceUnit || 'total',
                governorateId: body.governorateId,
                categoryId: body.categoryId || null,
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