import { BadRequestException } from '@nestjs/common';
import { ListingStatus } from '@prisma/client';

/**
 * T87 owner listings inbox (GET /listings/mine) — single source of
 * truth for scope, status filter and shape. The owner sees ALL of
 * their own listings in every status, including deactivated ones
 * (with deletedAt, so the client can show/reactivate state);
 * nobody else's listing can appear because the where is pinned to
 * sellerId = caller. Internal columns (normalized search text,
 * duplicate/contact-leak/stolen-photo moderation fields, riskScore,
 * image phash/ocr) are never selected or mapped.
 */
export const MY_LISTINGS_STATUS_MESSAGE_AR =
  'حالة الإعلان غير صالحة، اختر حالة من الحالات المتاحة.';

const LISTING_STATUSES = Object.values(ListingStatus) as string[];

/** Optional ?status= filter, validated against the ListingStatus enum. */
export function parseMyListingsStatus(
  query: any,
): ListingStatus | undefined {
  const status = query?.status;
  if (status === undefined) return undefined;
  if (typeof status !== 'string' || !LISTING_STATUSES.includes(status)) {
    throw new BadRequestException(MY_LISTINGS_STATUS_MESSAGE_AR);
  }
  return status as ListingStatus;
}

export function myListingsWhere(sellerId: string, status?: ListingStatus) {
  return {
    sellerId,
    ...(status !== undefined ? { status } : {}),
  };
}

/** Explicit allowlist mapping: no internal column can leak. */
export function myListingItem(row: any) {
  return {
    id: row.id,
    section: row.section,
    title: row.title,
    description: row.description,
    price: row.price,
    previousPrice: row.previousPrice ?? null,
    priceUnit: row.priceUnit,
    currency: row.currency,
    status: row.status,
    isVerified: row.isVerified ?? false,
    locationText: row.locationText ?? null,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    expiresAt: row.expiresAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt ?? null,
    governorate: row.governorate
      ? {
          id: row.governorate.id,
          nameAr: row.governorate.nameAr,
          nameEn: row.governorate.nameEn,
        }
      : null,
    category: row.category
      ? {
          id: row.category.id,
          section: row.category.section,
          nameAr: row.category.nameAr,
        }
      : null,
    images: [...(row.images ?? [])]
      .sort(
        (a: any, b: any) =>
          a.sort - b.sort || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      )
      .map((image: any) => ({
        id: image.id,
        url: image.url,
        sort: image.sort,
      })),
  };
}
