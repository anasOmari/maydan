import { OTP_SMS_UNAVAILABLE_MESSAGE_AR } from '../core/error-contract.policy.js';

/**
 * T51: OTP request abuse cap — single source of truth.
 *
 * Before T51 requestOtp created unlimited codes: anyone could SMS-bomb
 * a Jordanian number (real cost once SMS is connected) and, because
 * verifyOtp only checks the latest code with 5 attempts each, every
 * fresh code reset the guessing budget — brute force was unbounded.
 * Policy: at most MAX_OTP_REQUESTS_PER_WINDOW codes per phone per
 * window, counting every row created in the window (consumed/expired
 * included, so consuming a code does not buy more guesses). That
 * bounds guessing to 3 codes x 5 attempts = 15 tries per 10 minutes.
 * Boundary: a code exactly one window old no longer counts.
 * The code itself is never logged in production.
 */
export const MAX_OTP_REQUESTS_PER_WINDOW = 3;
export const OTP_REQUEST_WINDOW_MINUTES = 10;

export const OTP_RATE_LIMIT_MESSAGE_AR =
  'طلبت رمز التحقق عدة مرات. انتظر 10 دقائق ثم حاول مجددًا';
export const OTP_INVALID_PHONE_MESSAGE_AR =
  'اكتب رقم أردني كامل بصيغة +9627xxxxxxxx';

export const JORDAN_PHONE_PATTERN = /^\+9627\d{8}$/;

export function isValidJordanPhone(phone: unknown): phone is string {
  return typeof phone === 'string' && JORDAN_PHONE_PATTERN.test(phone.trim());
}

export function otpRequestWindowStart(now: Date): Date {
  return new Date(now.getTime() - OTP_REQUEST_WINDOW_MINUTES * 60 * 1000);
}

export function isAtOtpRequestLimit(requestsInWindow: number): boolean {
  return requestsInWindow >= MAX_OTP_REQUESTS_PER_WINDOW;
}

/** Dev keeps the code in the log (no SMS provider yet); production never. */
export function shouldLogOtpCode(nodeEnv: string | undefined): boolean {
  return nodeEnv !== 'production';
}

/**
 * T70: OTP delivery guard. Dev logs the code (no SMS provider yet)
 * and production NEVER logs it (shouldLogOtpCode above) — but in
 * production that also means nobody receives the code: creating the
 * row and answering {sent:true} would lock every user out while
 * claiming success. So production refuses Arabic 503 before any
 * OTP row exists, until a real SMS adapter is implemented and wired
 * here. SMS_PROVIDER / SMS_API_KEY are reserved names for that
 * adapter: setting them alone does not enable production OTP,
 * because env vars cannot send an SMS — code must.
 */
export { OTP_SMS_UNAVAILABLE_MESSAGE_AR };

export interface OtpDeliveryDecision {
  allowed: boolean;
  channel: 'dev_log' | null;
  reason: 'dev_log_non_production' | 'no_sms_adapter';
}

export function resolveOtpDelivery(
  env: Record<string, string | undefined> = process.env,
): OtpDeliveryDecision {
  if ((env.NODE_ENV ?? '').trim() !== 'production') {
    return { allowed: true, channel: 'dev_log', reason: 'dev_log_non_production' };
  }
  return { allowed: false, channel: null, reason: 'no_sms_adapter' };
}
