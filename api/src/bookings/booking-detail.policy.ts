/**
 * T88 booking detail (GET /bookings/:id) — single source of truth
 * for who may see a booking and the public shape. Only a
 * participant may read it: the customer, the listing's seller, or
 * the assigned delegate. Everyone else — and unknown or malformed
 * ids — gets the same Arabic 404, so booking existence is never
 * leaked to non-participants. Phones are never selected or mapped
 * (contact stays on-platform, T42 rule); payment gateway
 * references and refund reasons never leave either.
 */
export const BOOKING_DETAIL_NOT_FOUND_MESSAGE_AR = 'الحجز غير موجود.';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isBookingDetailId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function isBookingParticipant(
  row: {
    customerId: string;
    delegateId: string | null;
    listing?: { sellerId: string } | null;
  },
  userId: string,
): boolean {
  return (
    row.customerId === userId ||
    row.delegateId === userId ||
    row.listing?.sellerId === userId
  );
}

function personSummary(person: any) {
  return person
    ? { id: person.id, name: person.fullName ?? null }
    : null;
}

/**
 * Explicit allowlist mapping. Payments/refunds carry only safe
 * summary fields; currency comes from the booking (payments have
 * no currency column of their own).
 */
export function bookingDetailItem(row: any, delegate: any) {
  return {
    id: row.id,
    status: row.status,
    startDate: row.startDate ?? null,
    endDate: row.endDate ?? null,
    guests: row.guests ?? null,
    quantity: row.quantity,
    delivery: row.delivery ?? false,
    priceSnapshot: row.priceSnapshot,
    totalAmount: row.totalAmount,
    currency: row.currency,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    listing: row.listing
      ? {
          id: row.listing.id,
          title: row.listing.title,
          status: row.listing.status,
          section: row.listing.section,
          price: row.listing.price,
          priceUnit: row.listing.priceUnit,
          currency: row.listing.currency,
          deletedAt: row.listing.deletedAt ?? null,
        }
      : null,
    customer: personSummary(row.customer),
    seller: personSummary(row.listing?.seller),
    delegate: personSummary(delegate),
    payments: (row.payments ?? []).map((payment: any) => ({
      id: payment.id,
      status: payment.status,
      amount: payment.amount,
      escrowAmount: payment.escrowAmount,
      currency: row.currency,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
    })),
    refunds: (row.refunds ?? []).map((refund: any) => ({
      id: refund.id,
      status: refund.status,
      amount: refund.amount,
      currency: row.currency,
      createdAt: refund.createdAt,
    })),
  };
}
