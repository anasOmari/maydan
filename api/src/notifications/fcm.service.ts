import { Injectable, Logger } from '@nestjs/common';
import jwt from 'jsonwebtoken';

interface ServiceAccountConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface PushPayload {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushHealthStatus {
  provider: 'fcm';
  status: 'ready' | 'degraded';
}

export interface PushSendResult {
  sent: boolean;
  status: 'sent' | 'degraded' | 'failed';
  message?: string;
}

/**
 * Firebase Cloud Messaging (HTTP v1) sender configured strictly via env vars:
 * - FIREBASE_SERVICE_ACCOUNT_JSON (raw JSON or base64-encoded JSON), OR
 * - FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 *
 * No secrets are stored in code. When credentials are unset (local/CI),
 * health reports "degraded" and send() returns a clean degraded result without
 * leaking details or crashing.
 */
@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name);
  private cachedAccessToken: { token: string; expiresAtMs: number } | null =
    null;

  private loadConfig(): ServiceAccountConfig | null {
    const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
    if (rawJson) {
      try {
        const decoded = rawJson.startsWith('{')
          ? rawJson
          : Buffer.from(rawJson, 'base64').toString('utf8');
        const parsed = JSON.parse(decoded) as Record<string, unknown>;
        const projectId = String(parsed.project_id ?? '').trim();
        const clientEmail = String(parsed.client_email ?? '').trim();
        const privateKey = String(parsed.private_key ?? '')
          .replace(/\\n/g, '\n')
          .trim();
        if (projectId && clientEmail && privateKey) {
          return { projectId, clientEmail, privateKey };
        }
      } catch {
        this.logger.warn('Invalid FIREBASE_SERVICE_ACCOUNT_JSON format');
        return null;
      }
    }

    const projectId = (process.env.FIREBASE_PROJECT_ID ?? '').trim();
    const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL ?? '').trim();
    const privateKey = (process.env.FIREBASE_PRIVATE_KEY ?? '')
      .replace(/\\n/g, '\n')
      .trim();
    if (projectId && clientEmail && privateKey) {
      return { projectId, clientEmail, privateKey };
    }
    return null;
  }

  get isConfigured(): boolean {
    return this.loadConfig() !== null;
  }

  healthStatus(): PushHealthStatus {
    return {
      provider: 'fcm',
      status: this.isConfigured ? 'ready' : 'degraded',
    };
  }

  private async getAccessToken(cfg: ServiceAccountConfig): Promise<string> {
    const nowMs = Date.now();
    if (
      this.cachedAccessToken &&
      this.cachedAccessToken.expiresAtMs - 60_000 > nowMs
    ) {
      return this.cachedAccessToken.token;
    }

    const assertion = jwt.sign(
      {
        iss: cfg.clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
      },
      cfg.privateKey,
      { algorithm: 'RS256', expiresIn: 3600 },
    );

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });

    if (!res.ok) {
      throw new Error(`FCM OAuth token exchange failed (${res.status})`);
    }
    const json = (await res.json()) as {
      access_token: string;
      expires_in?: number;
    };
    const ttlMs = (json.expires_in ?? 3600) * 1000;
    this.cachedAccessToken = {
      token: json.access_token,
      expiresAtMs: nowMs + ttlMs,
    };
    return json.access_token;
  }

  async send(payload: PushPayload): Promise<PushSendResult> {
    const cfg = this.loadConfig();
    if (!cfg) {
      return {
        sent: false,
        status: 'degraded',
        message: 'Push notification service is currently unavailable',
      };
    }

    try {
      const accessToken = await this.getAccessToken(cfg);
      const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/messages:send`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: payload.token,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data: payload.data ?? {},
          },
        }),
      });
      if (!res.ok) {
        this.logger.warn(`FCM send rejected with status ${res.status}`);
        return {
          sent: false,
          status: 'failed',
          message: 'Push notification delivery failed',
        };
      }
      return { sent: true, status: 'sent' };
    } catch {
      this.logger.warn('FCM send failed');
      return {
        sent: false,
        status: 'failed',
        message: 'Push notification delivery failed',
      };
    }
  }
}
