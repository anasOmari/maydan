export const FULL_REFUND_HOURS_THRESHOLD = 72;
export const HALF_REFUND_HOURS_THRESHOLD = 24;

export interface CancellationInput {
  paid: boolean;
  escrowAmount: number;
  startDate: Date | null;
  now?: Date;
}

export interface CancellationSettlement {
  paid: boolean;
  escrowAmount: number;
  hoursRemaining: number | null;
  refundPercent: 0 | 50 | 100;
  refundAmount: number;
  providerReleasedAmount: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Pure domain calculation for the approved cancellation policy:
 * - > 72 hours before start: 100% refund, 0% released to provider
 * - 24..72 hours (inclusive) before start: 50% refund, 50% released to provider
 * - < 24 hours before start: 0% refund, 100% released to provider
 * - Unpaid (pending_payment): 0% refund, 0% released
 *
 * Invariant for paid bookings: refundAmount + providerReleasedAmount === escrowAmount.
 */
export function calculateCancellationSettlement(
  input: CancellationInput,
): CancellationSettlement {
  const escrowAmount = input.paid ? round2(Math.max(0, input.escrowAmount)) : 0;
  if (!input.paid || escrowAmount <= 0) {
    return {
      paid: false,
      escrowAmount: 0,
      hoursRemaining: null,
      refundPercent: 0,
      refundAmount: 0,
      providerReleasedAmount: 0,
    };
  }

  const now = input.now ?? new Date();
  const hoursRemaining = input.startDate
    ? round2((input.startDate.getTime() - now.getTime()) / 3_600_000)
    : null;

  let refundPercent: 0 | 50 | 100;
  if (hoursRemaining === null || hoursRemaining > FULL_REFUND_HOURS_THRESHOLD) {
    refundPercent = 100;
  } else if (hoursRemaining >= HALF_REFUND_HOURS_THRESHOLD) {
    refundPercent = 50;
  } else {
    refundPercent = 0;
  }

  const refundAmount = round2((escrowAmount * refundPercent) / 100);
  const providerReleasedAmount = round2(escrowAmount - refundAmount);

  return {
    paid: true,
    escrowAmount,
    hoursRemaining,
    refundPercent,
    refundAmount,
    providerReleasedAmount,
  };
}
