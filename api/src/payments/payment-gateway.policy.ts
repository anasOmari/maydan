/**
 * T69: mock payment must be impossible in production — single source.
 * The only gateway adapter that exists today is 'mock': it writes a
 * held_in_escrow payment row without charging anyone. In production
 * that would confirm bookings for free and fake escrow money, so
 * payBooking refuses (Arabic 503) before any read/write until a real
 * gateway adapter (CliQ/card) is implemented and wired here.
 * PAYMENT_GATEWAY / PAYMENT_GATEWAY_API_KEY are reserved names for
 * that adapter: setting them alone does NOT enable production
 * payments, because env vars cannot charge a customer — code must.
 * Non-production is unchanged: mock gateway for dev/test.
 */
import { PAYMENT_UNAVAILABLE_MESSAGE_AR } from '../core/error-contract.policy.js';

export { PAYMENT_UNAVAILABLE_MESSAGE_AR };

export interface PaymentGatewayDecision {
  allowed: boolean;
  gateway: 'mock' | null;
  reason: 'mock_non_production' | 'no_real_gateway_adapter';
}

export function resolvePaymentGateway(
  env: Record<string, string | undefined> = process.env,
): PaymentGatewayDecision {
  if ((env.NODE_ENV ?? '').trim() !== 'production') {
    return { allowed: true, gateway: 'mock', reason: 'mock_non_production' };
  }
  // Production: no real adapter exists yet, whatever env claims.
  return { allowed: false, gateway: null, reason: 'no_real_gateway_adapter' };
}
