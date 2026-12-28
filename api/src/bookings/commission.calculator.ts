export const DELEGATE_COMMISSION_PERCENT = 15;

export interface TourismSplitInput {
  grossAmount: number;
  netAmount: number;
}

export interface TourismDelegateSplit {
  grossAmount: number;
  platformCommission: number;
  netAmount: number;
  delegateCommissionPercent: number;
  delegateCommission: number;
  officeRemainder: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Pure domain calculation for tourism delegate settlement:
 * - netAmount = amount held in escrow after platform tourism commission.
 * - delegateCommission = 15% of netAmount.
 * - officeRemainder = netAmount - delegateCommission (no rounding drift).
 */
export function calculateTourismDelegateSplit(
  input: TourismSplitInput,
): TourismDelegateSplit {
  const grossAmount = round2(input.grossAmount);
  const netAmount = round2(input.netAmount);
  const platformCommission = round2(grossAmount - netAmount);
  const delegateCommission = round2(
    (netAmount * DELEGATE_COMMISSION_PERCENT) / 100,
  );
  const officeRemainder = round2(netAmount - delegateCommission);

  return {
    grossAmount,
    platformCommission,
    netAmount,
    delegateCommissionPercent: DELEGATE_COMMISSION_PERCENT,
    delegateCommission,
    officeRemainder,
  };
}
