import { BadRequestException } from '@nestjs/common';

/**
 * T45 browse search + price-range filters — single source of truth for
 * the query bounds. Filters only narrow the T44 cheapest-first paginated
 * browse; ordering, envelope and active-only rules stay in browse().
 */
/** Max trimmed search text length (UTF-16 code units, JS string length). */
export const BROWSE_Q_MAX_LENGTH = 100;
/** Listing.price is Decimal(10,2), so no bound above this can match. */
export const BROWSE_MAX_PRICE = 99_999_999.99;

export const BROWSE_SEARCH_MESSAGE_AR =
  'نص البحث غير صالح: لازم يكون نصًا لا يتجاوز 100 حرف';
export const BROWSE_PRICE_MESSAGE_AR =
  'نطاق السعر غير صالح: الأسعار لازم تكون أرقامًا غير سالبة بحد أقصى منزلتين عشريتين';
export const BROWSE_PRICE_RANGE_MESSAGE_AR =
  'نطاق السعر غير صالح: الحد الأدنى أكبر من الحد الأقصى';

export interface BrowseFilters {
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  sort: BrowseSort;
  verifiedOnly: boolean;
}

/**
 * T47 sort + trust filter. The comparison hub default is cheapest-first
 * and never changes implicitly: only an explicit allowlisted `sort`
 * value reorders, and only explicit `verifiedOnly=true` narrows to
 * sellers whose KYC is verified (User.kycStatus, not Listing.isVerified).
 */
export type BrowseSort = 'cheapest' | 'newest' | 'price_desc';
export const BROWSE_DEFAULT_SORT: BrowseSort = 'cheapest';
export const BROWSE_SORT_MESSAGE_AR =
  'ترتيب الفرز غير صالح: الخيارات هي الأرخص أولًا أو الأحدث أو الأعلى سعرًا';
export const BROWSE_VERIFIED_MESSAGE_AR =
  'فلتر البائع الموثّق غير صالح';

function parseBrowseSort(value: unknown): BrowseSort {
  if (value === undefined || value === 'cheapest') return 'cheapest';
  if (value === 'newest' || value === 'price_desc') return value;
  // Arrays/objects/numbers/empty/case variants: strict allowlist only,
  // never pass raw query input into orderBy.
  throw new BadRequestException(BROWSE_SORT_MESSAGE_AR);
}

function parseVerifiedOnly(value: unknown): boolean {
  if (value === undefined || value === false || value === 'false') {
    return false;
  }
  if (value === true || value === 'true') return true;
  throw new BadRequestException(BROWSE_VERIFIED_MESSAGE_AR);
}

/**
 * Deterministic order for every sort: tie-breaks end in id so equal
 * prices / equal timestamps never repeat or vanish across pages.
 * Default (cheapest) is byte-identical to the T44 ordering.
 */
export function browseOrderBy(sort: BrowseSort): any[] {
  switch (sort) {
    case 'newest':
      return [{ createdAt: 'desc' }, { id: 'desc' }];
    case 'price_desc':
      return [{ price: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }];
    default:
      return [{ price: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];
  }
}

function parseSearchText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    // Arrays/objects from repeated or nested query params, numbers, etc.
    throw new BadRequestException(BROWSE_SEARCH_MESSAGE_AR);
  }
  const q = value.trim();
  if (q.length === 0) return undefined; // empty search = no search
  if (q.length > BROWSE_Q_MAX_LENGTH) {
    throw new BadRequestException(BROWSE_SEARCH_MESSAGE_AR);
  }
  return q;
}

function parsePriceBound(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (
    typeof value === 'string' &&
    /^[0-9]+(\.[0-9]{1,2})?$/.test(value)
  ) {
    // Strict decimal only: no sign, whitespace, exponent, hex or empty
    // string (which Number('') would silently turn into 0).
    parsed = Number(value);
  } else {
    throw new BadRequestException(BROWSE_PRICE_MESSAGE_AR);
  }
  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > BROWSE_MAX_PRICE ||
    // At most 2 decimal places, matching Decimal(10,2) storage.
    parsed !== Math.round(parsed * 100) / 100
  ) {
    throw new BadRequestException(BROWSE_PRICE_MESSAGE_AR);
  }
  return parsed;
}

export function parseBrowseFilters(query: any): BrowseFilters {
  const q = parseSearchText(query?.q);
  const minPrice = parsePriceBound(query?.minPrice);
  const maxPrice = parsePriceBound(query?.maxPrice);
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    throw new BadRequestException(BROWSE_PRICE_RANGE_MESSAGE_AR);
  }
  return {
    q,
    minPrice,
    maxPrice,
    sort: parseBrowseSort(query?.sort),
    verifiedOnly: parseVerifiedOnly(query?.verifiedOnly),
  };
}

/**
 * Escape LIKE/ILIKE wildcards so q is a literal substring search on
 * Postgres (Prisma `contains` does not escape % and _ itself).
 */
export function escapeBrowseSearchText(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}
