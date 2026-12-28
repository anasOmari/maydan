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
  return { q, minPrice, maxPrice };
}

/**
 * Escape LIKE/ILIKE wildcards so q is a literal substring search on
 * Postgres (Prisma `contains` does not escape % and _ itself).
 */
export function escapeBrowseSearchText(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}
