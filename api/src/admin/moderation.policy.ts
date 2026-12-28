export const AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD = 3;

export const REPORT_STATUS = {
  open: 'open',
  confirmed: 'confirmed',
  dismissed: 'dismissed',
} as const;

export type ReportDecision = 'confirm' | 'dismiss';

export function shouldAutoSuspendListing(confirmedCount: number): boolean {
  return confirmedCount >= AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD;
}
