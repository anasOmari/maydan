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

/**
 * T52: auto-suspend counts DISTINCT confirmed reporters, never raw
 * rows — duplicate confirmed reports from one person (possible before
 * the T52 dedup guard, or via history) cannot suspend a listing.
 */
export function countDistinctReporters(
  rows: Array<{ reporterId: string }>,
): number {
  return new Set(rows.map((r) => r.reporterId)).size;
}
