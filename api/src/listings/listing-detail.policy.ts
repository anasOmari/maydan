import { ListingStatus } from '@prisma/client';

/**
 * T86 public listing detail — single source of truth for
 * visibility and shape. Visible only when the listing is active,
 * not soft-deleted, and its seller is active and not deleted
 * (same predicate as browse T81/T83); every other case — unknown,
 * pending/rejected/deactivated, banned or deleted seller, or a
 * malformed id — is the same Arabic 404, so existence of hidden
 * listings is never leaked. The seller phone and internal
 * moderation/search columns are never mapped.
 */
export const LISTING_DETAIL_NOT_FOUND_MESSAGE_AR = 'الإعلان غير موجود.';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isListingDetailId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function publicListingWhere(id: string) {
  return {
    id,
    status: ListingStatus.active,
    deletedAt: null,
    seller: { isActive: true, deletedAt: null },
  };
}

/** Explicit allowlist mapping: no phone/internal column can leak. */
export function listingDetailItem(row: any) {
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
    images: (row.images ?? []).map((image: any) => ({
      id: image.id,
      url: image.url,
      sort: image.sort,
    })),
    seller: row.seller
      ? {
          id: row.seller.id,
          name: row.seller.fullName ?? null,
          verified: row.seller.kycStatus === 'verified',
        }
      : null,
  };
}
