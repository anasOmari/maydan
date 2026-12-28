/**
 * T66: structured request logging + request-id — single source.
 * One JSON line per request to stdout. NEVER log headers, bodies,
 * query strings, tokens or secrets: only id/method/path/status/ms.
 */
import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';
const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/;

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID_RE.test(value);
}

/** Respect a sane incoming id (proxy/client tracing), else generate. */
export function resolveRequestId(
  incoming: unknown,
  generate: () => string = randomUUID,
): string {
  const first = Array.isArray(incoming) ? incoming[0] : incoming;
  return isValidRequestId(first) ? first : generate();
}

/** Path only: query strings can carry tokens, so they never reach logs. */
export function sanitizePath(url: unknown): string {
  const raw = typeof url === 'string' && url ? url : '/';
  const path = raw.split('?')[0].slice(0, 200) || '/';
  // Tokens can hide in path segments too (reset links, signed URLs):
  // redact long/JWT-like segments, keep UUIDs (ids, not secrets).
  return path
    .split('/')
    .map((seg) => {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return seg;
      if (seg.length >= 24 || /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(seg))
        return ':redacted';
      return seg;
    })
    .join('/');
}

export interface RequestLogInput {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  timestamp?: string;
}

export function buildRequestLogLine(input: RequestLogInput): string {
  const level = input.status >= 500 ? 'error' : input.status >= 400 ? 'warn' : 'info';
  return JSON.stringify({
    ts: input.timestamp ?? new Date().toISOString(),
    level,
    msg: 'request',
    requestId: input.requestId,
    method: String(input.method || 'GET').toUpperCase().slice(0, 10),
    path: sanitizePath(input.path),
    status: input.status,
    durationMs: Math.max(0, Math.round(input.durationMs)),
  });
}
