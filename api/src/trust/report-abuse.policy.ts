/**
 * T52: report abuse guards — single source of truth.
 *
 * Before T52 TrustService.report accepted anything: the same reporter
 * could file unlimited duplicate reports on one listing (flooding the
 * admin queue, and 3 confirmed duplicates from ONE person auto-
 * suspended the listing under T36), report themselves/their own
 * listing, report nonexistent targets, and banned accounts could
 * keep reporting with a still-valid JWT. Policy: one OPEN report per
 * reporter+target, at most MAX_REPORTS_PER_DAY per reporter per
 * 24 hours, no self-reports, banned reporters refused, reason/details
 * bounded, target must exist. Auto-suspend (admin) now counts
 * DISTINCT confirmed reporters, so duplicates can never suspend.
 */
export const MAX_REPORTS_PER_DAY = 10;
export const REPORT_REASON_MIN_LENGTH = 3;
export const REPORT_REASON_MAX_LENGTH = 200;
export const REPORT_DETAILS_MAX_LENGTH = 1000;

export const REPORT_DUPLICATE_MESSAGE_AR =
  'لديك بلاغ مفتوح مسبقًا عن هذا الهدف، وهو قيد المراجعة';
export const REPORT_RATE_LIMIT_MESSAGE_AR =
  'وصلت إلى الحد الأقصى للبلاغات اليوم (10 بلاغات). حاول غدًا';
export const REPORT_SELF_MESSAGE_AR = 'لا يمكنك الإبلاغ عن نفسك أو عن إعلانك';
export const REPORT_TARGET_NOT_FOUND_MESSAGE_AR = 'الهدف المُبلَّغ عنه غير موجود';
export const REPORT_INVALID_MESSAGE_AR =
  'اكتب سبب البلاغ (من 3 إلى 200 حرف) وحدد الإعلان أو المستخدم المُبلَّغ عنه';

export function reportWindowStart(now: Date): Date {
  return new Date(now.getTime() - 24 * 60 * 60 * 1000);
}

export function isAtReportDailyLimit(reportsInWindow: number): boolean {
  return reportsInWindow >= MAX_REPORTS_PER_DAY;
}

/** Returns trimmed reason/details, or null when the payload is invalid. */
export function parseReportText(body: any): {
  reason: string;
  details: string | null;
} | null {
  if (!body || typeof body !== 'object') return null;
  if (typeof body.reason !== 'string') return null;
  const reason = body.reason.trim();
  if (
    reason.length < REPORT_REASON_MIN_LENGTH ||
    reason.length > REPORT_REASON_MAX_LENGTH
  ) {
    return null;
  }
  let details: string | null = null;
  if (body.details !== undefined && body.details !== null) {
    if (typeof body.details !== 'string') return null;
    details = body.details.trim() || null;
    if (details && details.length > REPORT_DETAILS_MAX_LENGTH) return null;
  }
  return { reason, details };
}
