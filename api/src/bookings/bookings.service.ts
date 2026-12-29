import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { evaluateContactText } from '../core/contact-leak.policy.js';
import {
  browsePageMeta,
  parseBrowsePagination,
} from '../listings/browse-pagination.policy.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import {
  sellerBookingItem,
  sellerBookingsWhere,
} from './seller-bookings.policy.js';
import {
  BOOKING_DETAIL_NOT_FOUND_MESSAGE_AR,
  bookingDetailItem,
  isBookingDetailId,
  isBookingParticipant,
} from './booking-detail.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  COMPLETION_DISPUTED_MESSAGE_AR,
  COMPLETION_FORBIDDEN_MESSAGE_AR,
  COMPLETION_NOT_FOUND_MESSAGE_AR,
  COMPLETION_STATE_MESSAGE_AR,
  isCompletableStatus,
} from './booking-completion.policy.js';
import {
  parseReview,
  REVIEW_BOOKING_NOT_FOUND_MESSAGE_AR,
  REVIEW_CONTACT_MESSAGE_AR,
  REVIEW_DUPLICATE_MESSAGE_AR,
  REVIEW_NOT_COMPLETED_MESSAGE_AR,
  REVIEW_RATING_MESSAGE_AR,
} from './review.policy.js';
import {
  DELEGATE_ACCEPT_FORBIDDEN_MESSAGE_AR,
  DELEGATE_ACCEPT_NOT_FOUND_MESSAGE_AR,
  DELEGATE_ACCEPT_STATE_MESSAGE_AR,
  DELEGATE_ACCEPTABLE_STATUS,
  DELEGATE_ACCEPTED_STATUS,
} from './delegate-accept.policy.js';
import { calculateCancellationSettlement } from './cancellation.calculator.js';
import {
  calculateTourismDelegateSplit,
  TourismDelegateSplit,
} from './commission.calculator.js';
import {
  blockingOverlapWhere,
  BOOKING_CONFLICT_MESSAGE_AR,
  parseBookingRequest,
} from './booking-overlap.policy.js';
import { DISPUTE_ALLOWED_BOOKING_STATUSES } from './dispute.policy.js';
import {
  BOOKING_EXPIRED_MESSAGE_AR,
  isStalePending,
  stalePendingWhere,
} from './booking-expiry.policy.js';
import {
  activePendingWhere,
  isAtPendingLimit,
  PENDING_LIMIT_MESSAGE_AR,
} from './booking-pending-limit.policy.js';

@Injectable()
export class BookingsService {
  constructor(private prisma: PrismaService) {}

  async create(customerId: string, body: any, now?: Date) {
    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { isActive: true },
    });
    if (customer && !customer.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    // T48: strict dates/quantity/guests/listingId (400 Arabic) before
    // any database write; raw body values never reach Prisma.
    const request = parseBookingRequest(body, now ?? new Date());

    // T48: check + create in ONE transaction holding a row lock on the
    // listing (SELECT ... FOR UPDATE), so two concurrent requests for
    // the same dates cannot both pass the overlap check. The lock is
    // per-listing: other listings book in parallel.
    // T50: the customer row is locked FIRST (consistent lock order:
    // customer, then listing; no other path locks either row), so
    // concurrent creates by the same customer on DIFFERENT listings
    // serialize before the pending-cap count and cannot both pass it.
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${customerId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM listings WHERE id = ${request.listingId}::uuid FOR UPDATE`;
      // T50: expiry/cap decisions use the time AFTER lock waits, so a
      // pending that crossed the TTL while this request queued no
      // longer counts or blocks. An injected `now` (tests) is honored
      // exactly.
      const at = now ?? new Date();
      const listing = await tx.listing.findUnique({
        where: { id: request.listingId },
        include: { seller: { select: { isActive: true } } },
      });
      if (!listing || listing.status !== 'active' || !listing.seller?.isActive) {
        throw new BadRequestException('Listing not available');
      }
      if (listing.sellerId === customerId) {
        throw new BadRequestException('Cannot book your own listing');
      }
      // T49: lazy expiry under the same listing lock — stale unpaid
      // bookings for this listing release their dates before the
      // overlap check, so an abandoned checkout cannot block anyone.
      // Conditional updateMany: only still-pending, older-than-TTL
      // rows move; a concurrently confirmed booking is untouched.
      await tx.booking.updateMany({
        where: stalePendingWhere(at, { listingId: listing.id }),
        data: { status: 'cancelled' },
      });
      // T50: enforce the fresh-pending cap. The count only matches
      // createdAt >= cutoff, so the customer's stale pendings on other
      // listings never eat a slot (they expire via mine()/their own
      // listing path/admin sweep, T49) and confirmed/paid/cancelled
      // never count. Deliberately no customer-wide expiry update here:
      // locking booking rows across listings inside create() could
      // deadlock two customers expiring each other's stale rows under
      // different listing locks (Codex review). Refusal writes no
      // booking (rollback also undoes the listing expiry above — the
      // next attempt re-expires; same as the existing T48 409 path).
      const activePending = await tx.booking.count({
        where: activePendingWhere(customerId, at),
      });
      if (isAtPendingLimit(activePending)) {
        throw new HttpException(
          PENDING_LIMIT_MESSAGE_AR,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (request.dates) {
        const conflict = await tx.booking.findFirst({
          where: blockingOverlapWhere(listing.id, request.dates),
          select: { id: true },
        });
        if (conflict) {
          throw new ConflictException(BOOKING_CONFLICT_MESSAGE_AR);
        }
      }
      const total = Number(listing.price) * request.quantity;
      return tx.booking.create({
        data: {
          listingId: listing.id,
          customerId,
          startDate: request.dates?.startDate ?? null,
          endDate: request.dates?.endDate ?? null,
          guests: request.guests,
          quantity: request.quantity,
          totalAmount: total,
          status: 'pending_payment',
          priceSnapshot: listing.price,
        },
      });
    });
  }

  /**
   * T49: expire every stale pending_payment booking (optionally
   * scoped). Idempotent: the conditional update only matches rows
   * still pending and older than the TTL, so repeats are no-ops and
   * paid/confirmed/in_progress/disputed rows never move. Returns how
   * many bookings expired. No refund/payout rows: nothing was paid.
   */
  async expireStalePendingBookings(
    now: Date = new Date(),
    scope: Record<string, unknown> = {},
  ): Promise<number> {
    const result = await this.prisma.booking.updateMany({
      where: stalePendingWhere(now, scope),
      data: { status: 'cancelled' },
    });
    return result.count;
  }

  async mine(customerId: string, now: Date = new Date()) {
    // T49: never show the owner a dead checkout as still payable.
    await this.expireStalePendingBookings(now, { customerId });
    return this.prisma.booking.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      include: { listing: true, refunds: true },
    });
  }

  /**
   * T84 seller bookings inbox: bookings on MY listings only,
   * newest first (id tie-break), bounded pagination reusing the
   * T44 parser (limit cap 50, over-cap 400). Banned/deleted
   * seller gets Arabic 403. The customer phone is never selected
   * (privacy); listing title/status, dates and amounts included.
   */
  async sellerInbox(sellerId: string, query: any = {}) {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { isActive: true, deletedAt: true },
    });
    if (seller?.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (!seller || !seller.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const pagination = parseBrowsePagination(query);
    const where = sellerBookingsWhere(sellerId);
    const [total, rows] = await Promise.all([
      this.prisma.booking.count({ where }),
      this.prisma.booking.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.limit,
        select: {
          id: true,
          status: true,
          startDate: true,
          endDate: true,
          guests: true,
          quantity: true,
          delivery: true,
          priceSnapshot: true,
          totalAmount: true,
          currency: true,
          delegateId: true,
          createdAt: true,
          updatedAt: true,
          listing: {
            select: { id: true, title: true, status: true, section: true },
          },
          customer: { select: { id: true, fullName: true } },
        },
      }),
    ]);
    return {
      items: rows.map((row: any) => sellerBookingItem(row)),
      ...browsePageMeta(pagination, total),
    };
  }

  /**
   * T88 booking detail: participants only (customer, listing
   * seller, assigned delegate). Non-participants, unknown ids and
   * malformed ids all get the same Arabic 404 (no existence
   * leak); a banned/deleted requester gets Arabic 403 first. A
   * stale pending_payment booking is expired (T49) before it is
   * returned, so a dead checkout never shows as still payable —
   * but only after the participant check, so a stranger cannot
   * trigger state changes. Phones and gateway refs are never
   * selected (explicit select + policy allowlist).
   */
  async detail(userId: string, bookingId: string, now: Date = new Date()) {
    const requester = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, deletedAt: true },
    });
    if (requester?.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (!requester || !requester.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    if (!isBookingDetailId(bookingId)) {
      throw new NotFoundException(BOOKING_DETAIL_NOT_FOUND_MESSAGE_AR);
    }
    const row: any = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        customerId: true,
        delegateId: true,
        status: true,
        startDate: true,
        endDate: true,
        guests: true,
        quantity: true,
        delivery: true,
        priceSnapshot: true,
        totalAmount: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
        listing: {
          select: {
            id: true,
            sellerId: true,
            title: true,
            status: true,
            section: true,
            price: true,
            priceUnit: true,
            currency: true,
            deletedAt: true,
            seller: { select: { id: true, fullName: true } },
          },
        },
        customer: { select: { id: true, fullName: true } },
        payments: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            status: true,
            amount: true,
            escrowAmount: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        refunds: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, status: true, amount: true, createdAt: true },
        },
      },
    });
    if (!row || !isBookingParticipant(row, userId)) {
      throw new NotFoundException(BOOKING_DETAIL_NOT_FOUND_MESSAGE_AR);
    }
    if (isStalePending(row.status, row.createdAt, now)) {
      const expired = await this.expireStalePendingBookings(now, {
        id: row.id,
      });
      if (expired > 0) row.status = 'cancelled';
    }
    // No delegate relation in the schema: resolve the name by id.
    const delegate = row.delegateId
      ? await this.prisma.user.findUnique({
          where: { id: row.delegateId },
          select: { id: true, fullName: true },
        })
      : null;
    return bookingDetailItem(row, delegate);
  }

  async cancelPreview(customerId: string, bookingId: string, now?: Date) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.customerId !== customerId) {
      throw new ForbiddenException(
        'Only the booking owner can view cancellation details',
      );
    }
    // T49: an expired checkout is already cancelled; say so in Arabic
    // instead of quoting a cancellation settlement for it.
    const at = now ?? new Date();
    if (isStalePending(booking.status, booking.createdAt, at)) {
      const expiredCount = await this.expireStalePendingBookings(at, {
        id: booking.id,
      });
      if (expiredCount === 0) {
        // Confirmed by an in-TTL payment first; not an expiry.
        const current = await this.prisma.booking.findUnique({
          where: { id: booking.id },
          select: { status: true },
        });
        if (current && current.status !== 'cancelled') {
          throw new BadRequestException('Booking cannot be cancelled');
        }
      }
      throw new BadRequestException(BOOKING_EXPIRED_MESSAGE_AR);
    }
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new BadRequestException('Booking cannot be cancelled');
    }

    const heldPayments = booking.payments.filter(
      (p) => p.status === 'held_in_escrow',
    );
    const escrowAmount = heldPayments.reduce(
      (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
      0,
    );
    const paid = booking.status === 'confirmed' && heldPayments.length > 0;
    const settlement = calculateCancellationSettlement({
      paid,
      escrowAmount,
      startDate: booking.startDate,
      now,
    });

    return {
      bookingId: booking.id,
      ...settlement,
      currency: booking.currency,
    };
  }

  // Cancellation policy (approved 2026-12-28):
  // >72h before start -> 100% refund, 24..72h -> 50% refund, <24h -> 0% refund.
  // Refund + providerReleasedAmount === escrowAmount. Idempotent against repeats.
  async cancel(customerId: string, bookingId: string, body: any, now?: Date) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.customerId !== customerId) {
      throw new ForbiddenException(
        'Only the booking owner can cancel this booking',
      );
    }
    // T49: already expired by age — persist the expiry, no settlement.
    const at = now ?? new Date();
    if (isStalePending(booking.status, booking.createdAt, at)) {
      const expiredCount = await this.expireStalePendingBookings(at, {
        id: booking.id,
      });
      if (expiredCount === 0) {
        // Confirmed by an in-TTL payment first; not an expiry.
        const current = await this.prisma.booking.findUnique({
          where: { id: booking.id },
          select: { status: true },
        });
        if (current && current.status !== 'cancelled') {
          throw new BadRequestException('Booking cannot be cancelled');
        }
      }
      throw new BadRequestException(BOOKING_EXPIRED_MESSAGE_AR);
    }
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new BadRequestException(
        'Booking is already cancelled or completed',
      );
    }

    const heldPayments = booking.payments.filter(
      (p) => p.status === 'held_in_escrow',
    );
    const escrowAmount = heldPayments.reduce(
      (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
      0,
    );
    const paid = booking.status === 'confirmed' && heldPayments.length > 0;
    const settlement = calculateCancellationSettlement({
      paid,
      escrowAmount,
      startDate: booking.startDate,
      now,
    });
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 300)
        : 'customer_cancelled';

    if (settlement.refundAmount > 0) {
      await this.prisma.refund.create({
        data: {
          bookingId: booking.id,
          amount: settlement.refundAmount,
          reason,
        },
      });
    }

    if (settlement.providerReleasedAmount > 0) {
      await this.prisma.payout.create({
        data: {
          userId: booking.listing.sellerId,
          bookingId: booking.id,
          amount: settlement.providerReleasedAmount,
          kind: 'cancellation_compensation',
          status: 'pending',
        },
      });
    }

    for (const payment of heldPayments) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: settlement.refundPercent === 100 ? 'refunded' : 'released',
        },
      });
    }

    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'cancelled' },
    });

    return {
      bookingId: booking.id,
      status: 'cancelled',
      escrowAmount: settlement.escrowAmount,
      hoursRemaining: settlement.hoursRemaining,
      refundPercent: settlement.refundPercent,
      refundAmount: settlement.refundAmount,
      providerReleasedAmount: settlement.providerReleasedAmount,
      currency: booking.currency,
    };
  }

  async assignDelegate(
    officeUserId: string,
    bookingId: string,
    delegateUserId: string,
  ) {
    const cleanDelegateId =
      typeof delegateUserId === 'string' ? delegateUserId.trim() : '';
    if (!cleanDelegateId) {
      throw new BadRequestException('delegateId is required');
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.listing.sellerId !== officeUserId) {
      throw new ForbiddenException(
        'Only the tourism office owner can assign a delegate',
      );
    }
    if (booking.listing.section !== 'tourism') {
      throw new BadRequestException(
        'Delegate assignment is only available for tourism bookings',
      );
    }
    if (booking.status !== 'confirmed') {
      throw new BadRequestException(
        'Booking must be confirmed before assigning a delegate',
      );
    }
    if (cleanDelegateId === officeUserId) {
      throw new BadRequestException(
        'Tourism office owner cannot be assigned as delegate',
      );
    }

    const delegateUser = await this.prisma.user.findUnique({
      where: { id: cleanDelegateId },
      include: { delegateProfile: true },
    });
    if (!delegateUser || !delegateUser.isActive) {
      throw new BadRequestException('Delegate user not found or inactive');
    }
    if (delegateUser.delegateProfile && !delegateUser.delegateProfile.isActive) {
      throw new BadRequestException('Delegate profile is inactive');
    }

    return this.prisma.booking.update({
      where: { id: booking.id },
      data: { delegateId: cleanDelegateId },
      include: { listing: true },
    });
  }

  async delegateTasks(delegateUserId: string) {
    const [bookings, payouts] = await Promise.all([
      this.prisma.booking.findMany({
        where: { delegateId: delegateUserId },
        orderBy: { createdAt: 'desc' },
        include: { listing: true },
      }),
      this.prisma.payout.findMany({
        where: { userId: delegateUserId, kind: 'delegate_commission' },
      }),
    ]);

    const payoutByBooking = new Map(
      payouts
        .filter((p) => p.bookingId)
        .map((p) => [p.bookingId as string, Number(p.amount)]),
    );

    return bookings.map((b) => ({
      ...b,
      delegatePayoutAmount: payoutByBooking.get(b.id) ?? null,
    }));
  }

  async acceptDelegateTask(delegateUserId: string, bookingId: string) {
    // T63: atomic accept under the booking row lock (same lock as
    // complete/dispute), active delegate only, conditional status
    // claim. Concurrent accept/cancel/dispute serialize; the loser
    // gets an Arabic refusal with zero state change.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
      throw new NotFoundException(DELEGATE_ACCEPT_NOT_FOUND_MESSAGE_AR);
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { listing: true },
      });
      if (!booking) {
        throw new NotFoundException(DELEGATE_ACCEPT_NOT_FOUND_MESSAGE_AR);
      }
      if (booking.delegateId !== delegateUserId) {
        throw new ForbiddenException(DELEGATE_ACCEPT_FORBIDDEN_MESSAGE_AR);
      }
      // Lock the delegate row too, so a concurrent ban/delete
      // serializes with this accept instead of racing it.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${delegateUserId}::uuid FOR UPDATE`;
      const delegate = await tx.user.findUnique({
        where: { id: delegateUserId },
        select: { isActive: true, deletedAt: true },
      });
      if (!delegate || delegate.deletedAt) {
        throw new NotFoundException(DELEGATE_ACCEPT_NOT_FOUND_MESSAGE_AR);
      }
      if (!delegate.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      const claimed = await tx.booking.updateMany({
        where: { id: booking.id, status: DELEGATE_ACCEPTABLE_STATUS },
        data: { status: DELEGATE_ACCEPTED_STATUS },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(DELEGATE_ACCEPT_STATE_MESSAGE_AR);
      }
      return tx.booking.findUnique({
        where: { id: booking.id },
        include: { listing: true },
      });
    });
  }

  async completeDelegateTask(delegateUserId: string, bookingId: string) {
    return this.settleCompletedBooking(bookingId, (booking) => {
      if (booking.delegateId !== delegateUserId) {
        throw new ForbiddenException(COMPLETION_FORBIDDEN_MESSAGE_AR);
      }
    }, delegateUserId);
  }

  async openDispute(actorId: string, bookingId: string, body: any) {
    const reason =
      typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (reason.length < 5) {
      throw new BadRequestException('Dispute reason must be at least 5 characters');
    }

    // T62: same booking row lock as completion, so dispute vs
    // complete serialize and escrow cannot release under a dispute.
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { listing: true, payments: true },
      });
      if (!booking) {
        throw new NotFoundException('Booking not found');
      }

      const isCustomer = booking.customerId === actorId;
      const isProvider = booking.listing.sellerId === actorId;
      if (!isCustomer && !isProvider) {
        throw new ForbiddenException(
          'Only a booking party can open a dispute',
        );
      }

      if (booking.status === 'disputed') {
        throw new BadRequestException('Dispute already open for this booking');
      }
      if (
        !DISPUTE_ALLOWED_BOOKING_STATUSES.includes(
          booking.status as (typeof DISPUTE_ALLOWED_BOOKING_STATUSES)[number],
        )
      ) {
        throw new BadRequestException(
          'Dispute can only be opened on a paid active booking',
        );
      }

      const heldPayments = booking.payments.filter(
        (p) => p.status === 'held_in_escrow',
      );
      const escrowAmount = heldPayments.reduce(
        (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
        0,
      );
      if (heldPayments.length === 0 || escrowAmount <= 0) {
        throw new BadRequestException('No held escrow found for this booking');
      }

      const claimed = await tx.booking.updateMany({
        where: { id: booking.id, status: booking.status },
        data: { status: 'disputed' },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(COMPLETION_STATE_MESSAGE_AR);
      }

      await tx.adminAuditLog.create({
        data: {
          adminId: actorId,
          action: 'dispute.opened',
          entity: 'booking_dispute',
          entityId: booking.id,
          details: {
            reason,
            openedBy: actorId,
            party: isCustomer ? 'customer' : 'provider',
            escrowAmount,
            openedAt: new Date().toISOString(),
          },
        },
      });

      return {
        bookingId: booking.id,
        status: 'disputed',
        escrowAmount,
        currency: booking.currency,
        reason,
      };
    });
  }
  async complete(customerId: string, bookingId: string) {
    return this.settleCompletedBooking(bookingId, (booking) => {
      if (booking.customerId !== customerId) {
        throw new NotFoundException(COMPLETION_NOT_FOUND_MESSAGE_AR);
      }
    }, customerId);
  }

  /**
   * T62: completion + escrow release + payouts in ONE transaction
   * holding the booking row lock, re-reading state after the lock.
   * Concurrent complete calls (customer + delegate, double tap)
   * serialize: exactly one settles, the other gets Arabic 409 and
   * writes zero payouts. Each held payment is claimed with a
   * conditional updateMany before its payout is created.
   */
  private async settleCompletedBooking(
    bookingId: string,
    authorize: (booking: any) => void,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { payments: true, listing: true },
      });
      if (!booking) throw new NotFoundException(COMPLETION_NOT_FOUND_MESSAGE_AR);
      authorize(booking);
      const actor = await tx.user.findUnique({
        where: { id: actorId },
        select: { isActive: true, deletedAt: true },
      });
      if (!actor || actor.deletedAt !== null) {
        throw new NotFoundException(COMPLETION_NOT_FOUND_MESSAGE_AR);
      }
      if (!actor.isActive) throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      if (booking.status === 'disputed') {
        throw new ConflictException(COMPLETION_DISPUTED_MESSAGE_AR);
      }
      if (!isCompletableStatus(booking.status)) {
        throw new ConflictException(COMPLETION_STATE_MESSAGE_AR);
      }
      const claimed = await tx.booking.updateMany({
        where: { id: booking.id, status: booking.status },
        data: { status: 'completed' },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(COMPLETION_STATE_MESSAGE_AR);
      }
      let settlement: TourismDelegateSplit | null = null;
      for (const payment of booking.payments) {
        if (payment.status !== 'held_in_escrow') continue;
        const released = await tx.payment.updateMany({
          where: { id: payment.id, status: 'held_in_escrow' },
          data: { status: 'released' },
        });
        if (released.count !== 1) continue;
        const grossAmount = Number(payment.amount);
        const netAmount = Number(payment.escrowAmount ?? payment.amount);
        if (booking.listing.section === 'tourism' && booking.delegateId) {
          settlement = calculateTourismDelegateSplit({ grossAmount, netAmount });
          await tx.payout.create({
            data: {
              userId: booking.delegateId,
              bookingId: booking.id,
              amount: settlement.delegateCommission,
              kind: 'delegate_commission',
              status: 'pending',
            },
          });
          await tx.payout.create({
            data: {
              userId: booking.listing.sellerId,
              bookingId: booking.id,
              amount: settlement.officeRemainder,
              kind: 'tourism_office_net',
              status: 'pending',
            },
          });
        } else {
          await tx.payout.create({
            data: {
              userId: booking.listing.sellerId,
              bookingId: booking.id,
              amount: netAmount,
              kind: 'booking_escrow',
              status: 'pending',
            },
          });
        }
      }
      return {
        bookingId: booking.id,
        status: 'completed',
        escrow: 'released',
        ...(settlement
          ? { settlement: { ...settlement, currency: booking.currency } }
          : {}),
      };
    });
  }

  /**
   * T61 guards: integer rating 1-5, bounded comment with no contact
   * leak, completed booking only, banned reviewer refused, and a
   * second review is Arabic 409 (not a unique-key 500) under the
   * booking row lock.
   */
  async review(customerId: string, bookingId: string, body: any) {
    const parsed = parseReview(body);
    if (!parsed) throw new BadRequestException(REVIEW_RATING_MESSAGE_AR);
    if (parsed.comment && evaluateContactText(parsed.comment).flagged) {
      throw new BadRequestException(REVIEW_CONTACT_MESSAGE_AR);
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUnique({ where: { id: bookingId } });
      if (!booking || booking.customerId !== customerId) {
        throw new NotFoundException(REVIEW_BOOKING_NOT_FOUND_MESSAGE_AR);
      }
      const reviewer = await tx.user.findUnique({
        where: { id: customerId },
        select: { isActive: true, deletedAt: true },
      });
      if (!reviewer || reviewer.deletedAt !== null) {
        throw new NotFoundException(REVIEW_BOOKING_NOT_FOUND_MESSAGE_AR);
      }
      if (!reviewer.isActive) throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      if (booking.status !== 'completed') {
        throw new ConflictException(REVIEW_NOT_COMPLETED_MESSAGE_AR);
      }
      const existing = await tx.review.findUnique({ where: { bookingId } });
      if (existing) throw new ConflictException(REVIEW_DUPLICATE_MESSAGE_AR);
      return tx.review.create({
        data: {
          bookingId,
          customerId,
          rating: parsed.rating,
          comment: parsed.comment,
        },
      });
    });
  }
}
