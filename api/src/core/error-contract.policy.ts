/**
 * T68: unified API error contract — single source.
 * Every error body: { statusCode, code, message (Arabic), requestId,
 * timestamp, path }. Arabic messages from services pass through;
 * framework/English defaults become Arabic fallbacks (original kept
 * in `details` for 4xx only). 5xx never leaks internal messages,
 * stacks or config — generic Arabic only, health fields whitelisted.
 */
const FALLBACK_AR: Record<number, string> = {
  400: 'طلب غير صالح، راجع البيانات وحاول مرة ثانية.',
  401: 'لازم تسجل دخول أول.',
  403: 'ما عندك صلاحية لهذا الإجراء.',
  404: 'المطلوب غير موجود.',
  409: 'تعارض مع الحالة الحالية، حدّث الصفحة وحاول مرة ثانية.',
  413: 'الطلب كبير أكثر من اللازم، صغّر حجم البيانات وحاول مرة ثانية.',
  422: 'البيانات غير صالحة.',
  429: 'طلبات كثيرة بسرعة، جرّب بعد شوي.',
  500: 'صار خطأ عندنا، جرّب بعد شوي.',
  502: 'الخدمة غير متاحة حاليًا، جرّب بعد شوي.',
  503: 'الخدمة غير متاحة حاليًا، جرّب بعد شوي.',
};
const CODE: Record<number, string> = {
  400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN',
  404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE', 422: 'UNPROCESSABLE',
  429: 'TOO_MANY_REQUESTS', 500: 'INTERNAL_ERROR',
  502: 'BAD_GATEWAY', 503: 'SERVICE_UNAVAILABLE',
};
// Only these extra fields may ride along on a 5xx (health/readiness).
const SAFE_5XX_KEYS = ['status', 'database', 'services', 'dbLatencyMs', 'dbTimedOut', 'uptimeSec'];
const hasArabic = (s: string) => /[\u0600-\u06FF]/.test(s);

// T69/T70: the ONLY specific 5xx messages allowed through — exact
// strings defined here (single source), re-exported by the feature
// policies. Any other 5xx message stays generic, so internals and
// config still cannot leak through a crafted exception.
export const PAYMENT_UNAVAILABLE_MESSAGE_AR =
  'الدفع غير متاح حاليًا، جرّب بعد شوي.';
export const OTP_SMS_UNAVAILABLE_MESSAGE_AR =
  'خدمة رمز التحقق غير متاحة حاليًا، جرّب بعد شوي.';
const SAFE_503_MESSAGES: ReadonlySet<string> = new Set([
  PAYMENT_UNAVAILABLE_MESSAGE_AR,
  OTP_SMS_UNAVAILABLE_MESSAGE_AR,
]);

export interface ErrorContext {
  requestId: string;
  path: string;
  timestamp?: string;
}

export function normalizeError(
  status: unknown,
  response: unknown,
  ctx: ErrorContext,
): Record<string, unknown> {
  const statusCode =
    Number.isInteger(status) && (status as number) >= 400 && (status as number) <= 599
      ? (status as number)
      : 500;
  const obj =
    response && typeof response === 'object' && !Array.isArray(response)
      ? (response as Record<string, unknown>)
      : null;
  const rawMessage = typeof response === 'string' ? response : obj?.message;
  const details = Array.isArray(rawMessage)
    ? rawMessage.filter((m): m is string => typeof m === 'string').slice(0, 20)
    : undefined;
  const single = typeof rawMessage === 'string' ? rawMessage : undefined;
  const fallback = FALLBACK_AR[statusCode] ?? (statusCode >= 500 ? FALLBACK_AR[500] : FALLBACK_AR[400]);
  // Arabic passes only on 4xx; every 5xx is the generic fallback so
  // no internal detail rides along in a crafted message.
  const message =
    single && hasArabic(single) && statusCode < 500
      ? single
      : statusCode === 503 && single && SAFE_503_MESSAGES.has(single)
        ? single
        : fallback;
  const body: Record<string, unknown> = {
    statusCode,
    code: CODE[statusCode] ?? `HTTP_${statusCode}`,
    message,
    requestId: ctx.requestId,
    timestamp: ctx.timestamp ?? new Date().toISOString(),
    path: ctx.path,
  };
  if (statusCode < 500 && details?.length) body.details = details;
  else if (statusCode < 500 && single && !hasArabic(single)) body.details = [single];
  if (obj) {
    for (const [key, value] of Object.entries(obj)) {
      if (['message', 'error', 'statusCode', 'stack'].includes(key)) continue;
      if (statusCode >= 500 && !SAFE_5XX_KEYS.includes(key)) continue;
      if (key in body) continue;
      // Whitelisted 5xx fields are value-validated, never copied raw:
      // nested objects could smuggle config/secrets.
      if (statusCode >= 500) {
        const safe = sanitizeHealthField(key, value);
        if (safe !== undefined) body[key] = safe;
      } else {
        body[key] = value;
      }
    }
  }
  return body;
}

function sanitizeHealthField(key: string, value: unknown): unknown {
  if (key === 'status' || key === 'database')
    return typeof value === 'string' && /^[a-z_]{1,20}$/.test(value) ? value : undefined;
  if (key === 'dbLatencyMs' || key === 'uptimeSec')
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? Math.round(value)
      : undefined;
  if (key === 'dbTimedOut') return typeof value === 'boolean' ? value : undefined;
  if (key === 'services' && value && typeof value === 'object') {
    const out: Record<string, { provider: string; status: string }> = {};
    for (const name of ['storage', 'push'] as const) {
      const svc = (value as Record<string, unknown>)[name];
      if (svc && typeof svc === 'object') {
        const { provider, status } = svc as Record<string, unknown>;
        if (
          typeof provider === 'string' && /^[a-z]{1,20}$/.test(provider) &&
          typeof status === 'string' && /^[a-z]{1,20}$/.test(status)
        ) out[name] = { provider, status };
      }
    }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}
