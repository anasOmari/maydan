export const DISPUTE_DECISIONS = {
  refundCustomer: 'refund_customer',
  releaseProvider: 'release_provider',
} as const;

export type DisputeDecision =
  (typeof DISPUTE_DECISIONS)[keyof typeof DISPUTE_DECISIONS];

export const DISPUTE_ALLOWED_BOOKING_STATUSES = [
  'confirmed',
  'in_progress',
] as const;

export interface DisputeSettlement {
  decision: DisputeDecision;
  escrowAmount: number;
  refundAmount: number;
  providerReleasedAmount: number;
  nextBookingStatus: 'refunded' | 'completed';
  nextPaymentStatus: 'refunded' | 'released';
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isValidDisputeDecision(value: string): value is DisputeDecision {
  return (
    value === DISPUTE_DECISIONS.refundCustomer ||
    value === DISPUTE_DECISIONS.releaseProvider
  );
}

/**
 * Pure domain settlement for full dispute resolution:
 * - refund_customer: 100% refund to customer, 0 released to provider
 * - release_provider: 0 refund to customer, 100% released to provider
 * Invariant: refundAmount + providerReleasedAmount === escrowAmount.
 */
export function resolveDisputeSettlement(
  escrowAmount: number,
  decision: DisputeDecision,
): DisputeSettlement {
  const held = round2(Math.max(0, escrowAmount));
  if (decision === DISPUTE_DECISIONS.refundCustomer) {
    return {
      decision,
      escrowAmount: held,
      refundAmount: held,
      providerReleasedAmount: 0,
      nextBookingStatus: 'refunded',
      nextPaymentStatus: 'refunded',
    };
  }
  return {
    decision,
    escrowAmount: held,
    refundAmount: 0,
    providerReleasedAmount: held,
    nextBookingStatus: 'completed',
    nextPaymentStatus: 'released',
  };
}
