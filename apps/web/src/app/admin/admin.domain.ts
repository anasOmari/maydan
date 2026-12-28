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

const LISTING_STATUS_LABELS: Record<string, string> = {
  active: 'نشط',
  pending_review: 'بانتظار المراجعة',
  shadow_hold: 'موقوف',
  rejected: 'مرفوض',
  archived: 'مؤرشف',
};

export function listingStatusLabel(status: string | null | undefined): string {
  if (!status) return 'غير محدد';
  return LISTING_STATUS_LABELS[status] ?? status;
}
