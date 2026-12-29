/**
 * T84 seller bookings inbox — single source of truth for the
 * scope and the public shape. Only bookings whose listing belongs
 * to the seller; the customer phone is NEVER selected or mapped
 * (privacy: contact stays on-platform, same rule as T42 leak
 * detection). Pagination bounds reuse the T44 parser in the
 * service; this file only owns scope + shape.
 */
export function sellerBookingsWhere(sellerId: string) {
  return { listing: { sellerId } };
}

/** Explicit allowlist mapping: no phone can leak through a spread. */
export function sellerBookingItem(row: any) {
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
    delegateId: row.delegateId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    listing: row.listing
      ? {
          id: row.listing.id,
          title: row.listing.title,
          status: row.listing.status,
          section: row.listing.section,
        }
      : null,
    customer: row.customer
      ? { id: row.customer.id, name: row.customer.fullName ?? null }
      : null,
  };
}
