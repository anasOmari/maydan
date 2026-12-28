import { BadRequestException } from '@nestjs/common';

/**
 * T44 browse pagination — single source of truth for page/limit bounds.
 * Comparison stays cheapest-first; pagination only windows that order.
 */
export const BROWSE_DEFAULT_PAGE = 1;
export const BROWSE_DEFAULT_LIMIT = 20;
export const BROWSE_MAX_LIMIT = 50;
/** Caps skip=(page-1)*limit at 499,950 so a huge page cannot force a huge offset scan. */
export const BROWSE_MAX_PAGE = 10_000;

export const BROWSE_PAGINATION_MESSAGE_AR =
  'قيم الترقيم غير صالحة: page و limit لازم يكونوا أعدادًا صحيحة ضمن الحدود المسموحة';

export interface BrowsePagination {
  page: number;
  limit: number;
  skip: number;
}

function parseBoundedInt(
  value: unknown,
  fallback: number,
  max: number,
): number {
  if (value === undefined) return fallback;
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && /^[0-9]+$/.test(value)) {
    parsed = Number(value);
  } else {
    // Arrays/objects from repeated or nested query params, decimals,
    // exponents, signs, whitespace and empty strings are all rejected.
    throw new BadRequestException(BROWSE_PAGINATION_MESSAGE_AR);
  }
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new BadRequestException(BROWSE_PAGINATION_MESSAGE_AR);
  }
  return parsed;
}

export function parseBrowsePagination(query: any): BrowsePagination {
  const page = parseBoundedInt(query?.page, BROWSE_DEFAULT_PAGE, BROWSE_MAX_PAGE);
  const limit = parseBoundedInt(
    query?.limit,
    BROWSE_DEFAULT_LIMIT,
    BROWSE_MAX_LIMIT,
  );
  return { page, limit, skip: (page - 1) * limit };
}

export function browsePageMeta(pagination: BrowsePagination, total: number) {
  return {
    page: pagination.page,
    limit: pagination.limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
    hasMore: pagination.page * pagination.limit < total,
  };
}
