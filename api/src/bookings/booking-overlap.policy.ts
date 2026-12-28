import { BadRequestException } from '@nestjs/common';

/**
 * T48 double-booking prevention — single source of truth for booking
 * dates and overlap. A dated booking occupies the half-open interval
 * [startDate, endDate): the checkout day is free for the next guest, so
 * 10->12 and 12->14 coexist while 11->13 conflicts. Dateless bookings
 * (market quantity orders) stay allowed and never block dates.
 *
 * Blocking statuses hold the dates until they resolve; cancelled,
 * refunded and completed bookings free them. pending_payment blocks on
 * purpose: two customers must not both reach payment for the same days
 * (an abandoned pending booking is freed by cancellation; expiring
 * stale pending bookings is a separate launch task, not done here).
 */
export const BOOKING_BLOCKING_STATUSES = [
  'pending_payment',
  'confirmed',
  'in_progress',
  'disputed',
] as const;

export const BOOKING_MAX_DAYS = 365;
export const BOOKING_MAX_QUANTITY = 100;
export const BOOKING_MAX_GUESTS = 100;
/** Picker starts at "today"; allow a day of timezone/clock slack. */
export const BOOKING_PAST_GRACE_MS = 24 * 60 * 60 * 1000;

export const BOOKING_LISTING_MESSAGE_AR = 'الإعلان غير صالح';
export const BOOKING_DATES_MESSAGE_AR =
  'تواريخ الحجز غير صالحة: لازم تاريخ بداية ونهاية معًا، والنهاية بعد البداية، وبمدة لا تتجاوز سنة';
export const BOOKING_PAST_MESSAGE_AR =
  'تواريخ الحجز غير صالحة: تاريخ البداية في الماضي';
export const BOOKING_QUANTITY_MESSAGE_AR =
  'الكمية أو عدد الضيوف غير صالح: لازم أعداد صحيحة بين 1 و100';
export const BOOKING_CONFLICT_MESSAGE_AR =
  'هذه التواريخ محجوزة مسبقًا لهذا الإعلان، اختر تواريخ أخرى';

export interface BookingDates {
  startDate: Date;
  endDate: Date;
}

export interface ParsedBookingRequest {
  listingId: string;
  dates: BookingDates | null;
  guests: number | null;
  quantity: number;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function parseDate(value: unknown): Date {
  // Only strict ISO strings from the client (Flutter toIso8601String);
  // numbers/objects/arrays/booleans and loose formats like 02/10/2027
  // never reach Date or the database, and impossible calendar dates
  // (2027-02-30) are rejected instead of silently normalized.
  if (typeof value !== 'string') {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  const match = ISO_DATE_RE.exec(value.trim());
  if (!match) {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  const [, y, mo, d, hh, mm, ss] = match;
  const [year, month, day] = [Number(y), Number(mo), Number(d)];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day ||
    (hh !== undefined && Number(hh) > 23) ||
    (mm !== undefined && Number(mm) > 59) ||
    (ss !== undefined && Number(ss) > 59)
  ) {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  return date;
}

function parseDates(body: any, now: Date): BookingDates | null {
  const hasStart = body?.startDate !== undefined && body?.startDate !== null;
  const hasEnd = body?.endDate !== undefined && body?.endDate !== null;
  if (!hasStart && !hasEnd) return null;
  if (!hasStart || !hasEnd) {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  const startDate = parseDate(body.startDate);
  const endDate = parseDate(body.endDate);
  if (endDate.getTime() <= startDate.getTime()) {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  if (
    endDate.getTime() - startDate.getTime() >
    BOOKING_MAX_DAYS * 24 * 60 * 60 * 1000
  ) {
    throw new BadRequestException(BOOKING_DATES_MESSAGE_AR);
  }
  if (startDate.getTime() < now.getTime() - BOOKING_PAST_GRACE_MS) {
    throw new BadRequestException(BOOKING_PAST_MESSAGE_AR);
  }
  return { startDate, endDate };
}

function parseBoundedInt(
  value: unknown,
  fallback: number | null,
  max: number,
): number | null {
  if (value === undefined || value === null) return fallback;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > max
  ) {
    throw new BadRequestException(BOOKING_QUANTITY_MESSAGE_AR);
  }
  return value;
}

/** Strictly parse a create-booking body; raw input never reaches Prisma. */
export function parseBookingRequest(
  body: any,
  now: Date = new Date(),
): ParsedBookingRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(BOOKING_LISTING_MESSAGE_AR);
  }
  if (typeof body.listingId !== 'string' || !UUID_RE.test(body.listingId)) {
    throw new BadRequestException(BOOKING_LISTING_MESSAGE_AR);
  }
  return {
    listingId: body.listingId,
    dates: parseDates(body, now),
    guests: parseBoundedInt(body.guests, null, BOOKING_MAX_GUESTS),
    quantity: parseBoundedInt(body.quantity, 1, BOOKING_MAX_QUANTITY) as number,
  };
}

/**
 * Prisma where for a blocking booking overlapping [start, end):
 * existing.start < new.end AND existing.end > new.start. Null-dated
 * rows never match lt/gt in SQL, so dateless orders cannot block.
 */
export function blockingOverlapWhere(listingId: string, dates: BookingDates) {
  return {
    listingId,
    status: { in: [...BOOKING_BLOCKING_STATUSES] },
    startDate: { lt: dates.endDate },
    endDate: { gt: dates.startDate },
  };
}

/** Pure half-open overlap, exported for tests and reuse. */
export function datesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}
