/**
 * T71: security headers + JSON body size limit — single source.
 * This is a JSON API (plus static /uploads images): nothing here is
 * ever framed, sniffed, or executed as a document, so the strictest
 * values apply. No new dependency (no helmet): four headers set by
 * one idempotent handler, wired in AppModule (all Nest routes) and
 * in main.ts for static /uploads which bypasses Nest middleware.
 * Body limit bounds memory/CPU per request; oversized bodies get
 * the T68 error contract with 413 Arabic (see error-contract.policy).
 */
export const JSON_BODY_LIMIT = '256kb';
export const JSON_BODY_LIMIT_BYTES = 256 * 1024;

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

export function securityHeadersHandler(req: any, res: any, next: any): void {
  // /uploads falls through to Nest on a miss: set headers once.
  if (!req.__maydanSecurityHeaders) {
    req.__maydanSecurityHeaders = true;
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      res.setHeader?.(name, value);
    }
    res.removeHeader?.('x-powered-by');
  }
  next();
}
