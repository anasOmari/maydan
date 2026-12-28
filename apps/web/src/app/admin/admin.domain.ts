export type PendingListing = {
  id: string;
  title: string;
  section: string;
  price: number | string;
  status: string;
};

export type OpenReport = {
  id: string;
  reason: string;
  details: string | null;
  status: string;
  createdAt: string;
  confirmedReportsCount: number;
  listing: {
    id: string;
    title: string;
    section: string;
    status: string;
  } | null;
  reporter: {
    id: string;
    phone: string;
    fullName: string | null;
  } | null;
};

export type ResolveReportResponse = {
  reportId: string;
  status: string;
  listingId: string | null;
  confirmedReportsCount: number;
  autoSuspended: boolean;
  listingStatus: string | null;
};

export type DisputeDecision = 'refund_customer' | 'release_provider';

export type OpenDispute = {
  bookingId: string;
  status: string;
  listingTitle: string;
  section: string;
  customer: { id: string; phone: string; fullName: string | null } | null;
  provider: { id: string; phone: string; fullName: string | null } | null;
  escrowAmount: number;
  currency: string;
  reason: string;
  openedAt: string;
};

export type ResolveDisputeResponse = {
  bookingId: string;
  decision: DisputeDecision;
  status: string;
  escrowAmount: number;
  refundAmount: number;
  providerReleasedAmount: number;
  currency: string;
};

export type UserBanStatus = 'active' | 'banned';

export type FlaggedUser = {
  id: string;
  phone: string;
  fullName: string | null;
  isActive: boolean;
  banStatus: UserBanStatus;
  suspendedListingsCount: number;
  reportsCount: number;
};

export type UserBanResponse = {
  userId: string;
  isActive: boolean;
  banStatus: UserBanStatus;
  reason: string;
};

export type SuspiciousPriceListing = {
  id: string;
  title: string;
  section: string;
  categoryId: string;
  price: number;
  oldPrice: number | null;
  newPrice: number;
  currency: string;
  status: string;
  median: number | null;
  threshold: number | null;
  ratio: number | null;
  comparablesCount: number;
};

export type ResolveSuspiciousPriceResponse = {
  listingId: string;
  decision: 'approve' | 'reject';
  status: string;
  price: number;
  oldPrice: number | null;
  newPrice: number;
  median: number | null;
  threshold: number | null;
  ratio: number | null;
};

const LISTING_STATUS_LABELS: Record<string, string> = {
  active: 'نشط',
  pending_review: 'بانتظار المراجعة',
  shadow_hold: 'موقوف',
  rejected: 'مرفوض',
  archived: 'مؤرشف',
};

const BOOKING_STATUS_LABELS: Record<string, string> = {
  confirmed: 'مؤكد',
  in_progress: 'جارٍ',
  disputed: 'نزاع مفتوح',
  refunded: 'مسترد بالكامل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

const DISPUTE_DECISION_LABELS: Record<DisputeDecision, string> = {
  refund_customer: 'استرداد كامل للزبون',
  release_provider: 'تحرير كامل لمقدم الخدمة',
};

const USER_BAN_STATUS_LABELS: Record<UserBanStatus, string> = {
  active: 'نشط',
  banned: 'محظور',
};

export function listingStatusLabel(status: string | null | undefined): string {
  if (!status) return 'غير محدد';
  return LISTING_STATUS_LABELS[status] ?? status;
}

export function bookingStatusLabel(status: string | null | undefined): string {
  if (!status) return 'غير محدد';
  return BOOKING_STATUS_LABELS[status] ?? status;
}

export function disputeDecisionLabel(decision: DisputeDecision): string {
  return DISPUTE_DECISION_LABELS[decision];
}

export function userBanStatusLabel(status: UserBanStatus): string {
  return USER_BAN_STATUS_LABELS[status];
}

export type DuplicateListing = {
  id: string;
  title: string;
  description: string;
  section: string;
  price: number;
  currency: string;
  status: string;
  matchReason: string | null;
  original: {
    id: string;
    title: string;
    description: string;
    price: number;
    status: string;
  } | null;
};

export type ResolveDuplicateResponse = {
  listingId: string;
  decision: 'approve' | 'reject';
  status: string;
  matchedListingId: string | null;
  matchReason: string | null;
};

const DUPLICATE_REASON_LABELS: Record<string, string> = {
  same_title: 'نفس العنوان',
  near_identical_description: 'وصف شبه مطابق',
};

export function duplicateReasonLabel(reason: string | null | undefined): string {
  if (!reason) return 'غير محدد';
  return DUPLICATE_REASON_LABELS[reason] ?? reason;
}

export type ContactLeakListing = {
  id: string;
  title: string;
  description: string;
  section: string;
  price: number;
  currency: string;
  status: string;
  contactLeakType: string | null;
  contactLeakSnippet: string | null;
};

export type ResolveContactLeakResponse = {
  listingId: string;
  decision: 'approve' | 'reject';
  status: string;
  contactLeakType: string | null;
  contactLeakSnippet: string | null;
};

const CONTACT_LEAK_TYPE_LABELS: Record<string, string> = {
  phone: 'رقم هاتف',
  messaging_number: 'رقم واتساب/تلغرام',
  email: 'بريد إلكتروني',
  url: 'رابط',
  domain: 'نطاق موقع',
};

export function contactLeakTypeLabel(type: string | null | undefined): string {
  if (!type) return 'غير محدد';
  return CONTACT_LEAK_TYPE_LABELS[type] ?? type;
}

export type StolenPhotoListing = {
  id: string;
  title: string;
  description: string;
  section: string;
  price: number;
  currency: string;
  status: string;
  stolenPhotoPhash: string | null;
  flaggedImages: {
    id: string;
    url: string;
    phash: string | null;
    stolenOfId: string | null;
  }[];
  originals: {
    id: string;
    title: string;
    price: number;
    status: string;
  }[];
};

export type ResolveStolenPhotoResponse = {
  listingId: string;
  decision: 'approve' | 'reject';
  status: string;
  stolenPhotoOfId: string | null;
  flaggedCount: number;
};

// T76 admin audit-log section: types, labels, query building and page
// math live in domain; the page only renders state and forwards input.
export type AuditLogItem = {
  id: string;
  adminId: string;
  action: string;
  entity: string;
  entityId: string | null;
  details: unknown;
  createdAt: string;
};

export type AuditLogPage = {
  items: AuditLogItem[];
  total: number;
  limit: number;
  offset: number;
};

export type AuditLogFilters = {
  entity: string;
  action: string;
  adminId: string;
};

export const AUDIT_LOG_PAGE_SIZE = 20;

const AUDIT_ENTITY_LABELS: Record<string, string> = {
  listing: 'إعلان',
  booking: 'حجز',
  report: 'بلاغ',
  user: 'مستخدم',
};

export function auditEntityLabel(entity: string): string {
  return AUDIT_ENTITY_LABELS[entity] ?? entity;
}

export function auditLogQuery(
  filters: AuditLogFilters,
  offset: number,
): string {
  const params = new URLSearchParams({
    limit: String(AUDIT_LOG_PAGE_SIZE),
    offset: String(Math.max(0, offset)),
  });
  for (const key of ['entity', 'action', 'adminId'] as const) {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  }
  return params.toString();
}

export function auditLogPageInfo(page: AuditLogPage) {
  const from = page.total === 0 ? 0 : page.offset + 1;
  const to = Math.min(page.total, page.offset + page.items.length);
  return {
    from,
    to,
    hasPrev: page.offset > 0,
    hasNext: page.offset + page.items.length < page.total,
    prevOffset: Math.max(0, page.offset - AUDIT_LOG_PAGE_SIZE),
    nextOffset: page.offset + AUDIT_LOG_PAGE_SIZE,
  };
}
