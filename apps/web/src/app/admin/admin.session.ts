/**
 * T80 admin web session lifecycle — all session logic lives here, not
 * in presentation. The page only renders state and forwards input.
 *
 * Before T80 the admin page kept a manually pasted access token in
 * localStorage forever: no refresh on 401 (access tokens live 15
 * minutes, so the panel silently broke), no logout (the refresh
 * session could never be revoked from the web), and every section
 * rendered for anyone who opened the page.
 *
 * Now: access+refresh tokens are stored together; any admin call that
 * gets 401 triggers ONE single-flight POST /auth/refresh (concurrent
 * 401s share the in-flight promise — refresh tokens rotate, so
 * parallel refreshes would revoke the session as reuse) and the
 * original request is retried exactly once with the rotated tokens.
 * Refresh rejection, or a second 401, clears storage and reports the
 * Arabic reason (expired vs banned) so the page returns to login.
 * Logout POSTs /auth/logout and clears local storage in `finally`,
 * even when the network fails. The refresh call itself bypasses the
 * wrapper, so no retry loop is possible. A network failure during
 * refresh keeps the tokens (it is not proof the session died).
 */

export const ADMIN_ACCESS_TOKEN_KEY = 'adminAccessToken';
export const ADMIN_REFRESH_TOKEN_KEY = 'adminRefreshToken';
/** Pre-T80 key: read once for migration, removed on any clear/save. */
export const ADMIN_LEGACY_TOKEN_KEY = 'adminToken';

export const ADMIN_SESSION_EXPIRED_MESSAGE_AR =
  'انتهت الجلسة أو أُلغيت، سجّل الدخول من جديد.';
export const ADMIN_SESSION_BANNED_MESSAGE_AR =
  'تم حظر هذا الحساب لمخالفة سياسات المنصة.';
export const ADMIN_NOT_ADMIN_MESSAGE_AR =
  'هذا الحساب ما عنده صلاحية أدمن.';
export const ADMIN_SESSION_TEMPORARY_MESSAGE_AR =
  'تعذر تجديد الجلسة مؤقتًا، حاول مجددًا بعد قليل.';

export interface AdminTokens {
  accessToken: string;
  refreshToken: string;
}

export interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

/** Thrown when the session is dead; message is the Arabic login reason. */
export class AdminSessionExpiredError extends Error {
  constructor(messageAr: string) {
    super(messageAr);
    this.name = 'AdminSessionExpiredError';
  }
}

/** Banned wording from the API wins; any other rejection = expired. */
export function adminSessionMessage(serverMessage: unknown): string {
  if (
    typeof serverMessage === 'string' &&
    serverMessage.includes('حظر')
  ) {
    return ADMIN_SESSION_BANNED_MESSAGE_AR;
  }
  return ADMIN_SESSION_EXPIRED_MESSAGE_AR;
}

export class AdminSession {
  private refreshInFlight: Promise<AdminTokens> | null = null;
  // Bumped on clear/logout so a refresh that was in flight cannot
  // resurrect a session the admin just ended (Codex review, T80).
  private generation = 0;

  constructor(
    private readonly apiBase: string,
    private readonly storage: SessionStorageLike,
    private readonly fetchFn: FetchLike = (input, init) =>
      fetch(input, init),
    private readonly onExpired: (messageAr: string) => void = () => {},
    private readonly onTokensChanged: (tokens: AdminTokens) => void = () => {},
  ) {}

  tokens(): AdminTokens {
    return {
      accessToken:
        this.storage.getItem(ADMIN_ACCESS_TOKEN_KEY) ??
        this.storage.getItem(ADMIN_LEGACY_TOKEN_KEY) ??
        '',
      refreshToken: this.storage.getItem(ADMIN_REFRESH_TOKEN_KEY) ?? '',
    };
  }

  save(tokens: AdminTokens): void {
    this.storage.setItem(ADMIN_ACCESS_TOKEN_KEY, tokens.accessToken);
    if (tokens.refreshToken) {
      this.storage.setItem(ADMIN_REFRESH_TOKEN_KEY, tokens.refreshToken);
    } else {
      this.storage.removeItem(ADMIN_REFRESH_TOKEN_KEY);
    }
    this.storage.removeItem(ADMIN_LEGACY_TOKEN_KEY);
    this.onTokensChanged(tokens);
  }

  clear(): void {
    this.generation += 1;
    this.storage.removeItem(ADMIN_ACCESS_TOKEN_KEY);
    this.storage.removeItem(ADMIN_REFRESH_TOKEN_KEY);
    this.storage.removeItem(ADMIN_LEGACY_TOKEN_KEY);
  }

  private expire(serverMessage?: unknown): never {
    const messageAr = adminSessionMessage(serverMessage);
    this.clear();
    this.onExpired(messageAr);
    throw new AdminSessionExpiredError(messageAr);
  }

  /** Single-flight: concurrent callers share one refresh request. */
  private refresh(): Promise<AdminTokens> {
    const generation = this.generation;
    this.refreshInFlight ??= (async () => {
      const { refreshToken } = this.tokens();
      if (!refreshToken) this.expire();
      const res = await this.fetchFn(`${this.apiBase}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (generation !== this.generation) {
        // Logged out / cleared while refreshing: do not save rotated
        // tokens over the cleared storage.
        throw new AdminSessionExpiredError(ADMIN_SESSION_EXPIRED_MESSAGE_AR);
      }
      if (!res.ok) {
        // 429/5xx are transient (rate limit, server hiccup): they do
        // not prove the refresh token died, so keep the session.
        if (res.status === 429 || res.status >= 500) {
          throw new Error(ADMIN_SESSION_TEMPORARY_MESSAGE_AR);
        }
        const body = await res.json().catch(() => null);
        this.expire(body?.message);
      }
      const body = (await res.json()) as Partial<AdminTokens>;
      if (!body.accessToken || !body.refreshToken) this.expire();
      const rotated: AdminTokens = {
        accessToken: body.accessToken as string,
        refreshToken: body.refreshToken as string,
      };
      this.save(rotated);
      return rotated;
    })().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private send(
    path: string,
    init: RequestInit,
    accessToken: string,
  ): Promise<Response> {
    return this.fetchFn(`${this.apiBase}${path}`, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        Authorization: `Bearer ${accessToken}`,
      },
    });
  }

  /**
   * Authenticated admin call: 401 -> single-flight refresh -> retry
   * exactly once. A second 401 expires the session (no loop). 403 is
   * returned as-is: authenticated but not an admin.
   */
  async authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const usedToken = this.tokens().accessToken;
    const first = await this.send(path, init, usedToken);
    if (first.status !== 401) return first;
    // Delayed 401: another call already refreshed while this request
    // was in flight. Retry with the rotated token instead of burning
    // a second refresh (which rotation would treat as reuse).
    const currentToken = this.tokens().accessToken;
    if (currentToken && currentToken !== usedToken) {
      const retried = await this.send(path, init, currentToken);
      if (retried.status !== 401) return retried;
    }
    const rotated = await this.refresh();
    const retry = await this.send(path, init, rotated.accessToken);
    if (retry.status === 401) this.expire();
    return retry;
  }

  /** Revoke server-side, clear locally even if the network fails. */
  async logout(): Promise<void> {
    const { refreshToken } = this.tokens();
    try {
      if (refreshToken) {
        await this.fetchFn(`${this.apiBase}/auth/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
      }
    } catch {
      // Network failure must not trap the admin in a live session.
    } finally {
      this.clear();
    }
  }
}
