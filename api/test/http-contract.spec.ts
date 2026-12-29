import { INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminController } from '../src/admin/admin.controller.js';
import { AdminService } from '../src/admin/admin.service.js';
import { AuthController } from '../src/auth/auth.controller.js';
import { AuthGuard } from '../src/auth/auth.guard.js';
import { AuthService } from '../src/auth/auth.service.js';
import { SessionRateLimitGuard } from '../src/auth/session-rate-limit.guard.js';
import { TokenService } from '../src/auth/token.service.js';
import { ErrorContractFilter } from '../src/core/error-contract.filter.js';
import { RateLimitGuard } from '../src/core/rate-limit.guard.js';
import { ListingsController } from '../src/listings/listings.controller.js';
import { ListingsService } from '../src/listings/listings.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { StorageService } from '../src/storage/storage.service.js';

/**
 * T77 HTTP contract tests: real Nest routing + guards + error filter
 * over supertest, with only Prisma/storage faked in memory. Proves
 * refresh/logout/audit-logs/disguised-image routes and their guards
 * at the HTTP boundary, not only unit policy. Real PostgreSQL and
 * real object storage remain staging-only.
 */
function makeFakePrisma() {
  const sessions: any[] = [];
  const tokens: any[] = [];
  const auditLogs = [
    { id: 'log-2', adminId: 'admin-1', action: 'listing.active', entity: 'listing', entityId: 'l-1', details: null, createdAt: new Date('2027-01-02') },
    { id: 'log-1', adminId: 'admin-1', action: 'user.ban', entity: 'user', entityId: 'u-9', details: null, createdAt: new Date('2027-01-01') },
  ];
  let seq = 0;
  const match = (row: any, where: any) =>
    Object.entries(where).every(([k, v]) => row[k] === v);
  const client: any = {
    userSession: {
      create: async ({ data }: any) => {
        const row = { id: `session-${++seq}`, revokedAt: null, ...data };
        sessions.push(row);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        const hit = sessions.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    refreshToken: {
      create: async ({ data }: any) => {
        const row = { id: `token-${++seq}`, revokedAt: null, ...data };
        tokens.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => {
        const row = tokens.find((t) => t.tokenHash === where.tokenHash);
        if (!row) return null;
        const session = sessions.find((s) => s.id === row.sessionId);
        return {
          ...row,
          session: { ...session, user: { id: session.userId, isActive: true } },
        };
      },
      updateMany: async ({ where, data }: any) => {
        const hit = tokens.filter((r) => match(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      },
    },
    userRole: {
      findFirst: async ({ where }: any) =>
        where.userId === 'admin-1' ? { id: 'role-1' } : null,
    },
    adminAuditLog: {
      findMany: async ({ where, take, skip }: any) =>
        auditLogs.filter((r) => match(r, where)).slice(skip, skip + take),
      count: async ({ where }: any) =>
        auditLogs.filter((r) => match(r, where)).length,
    },
    user: { findUnique: async () => ({ isActive: true }) },
    listing: {
      findUnique: async ({ where }: any) => ({
        id: where.id,
        sellerId: 'user-1',
        status: 'active',
        riskScore: 0,
      }),
      updateMany: async () => ({ count: 1 }),
    },
    listingImage: {
      findMany: async () => [],
      findFirst: async () => null,
      count: async () => 0,
      create: async ({ data }: any) => ({ id: 'img-1', ...data }),
    },
    $transaction: async (fn: any) => fn(client),
  };
  return client;
}

const storageWrites: string[] = [];

async function buildApp() {
  const moduleRef = await Test.createTestingModule({
    controllers: [AuthController, AdminController, ListingsController],
    providers: [
      AuthService,
      TokenService,
      AuthGuard,
      SessionRateLimitGuard,
      AdminService,
      ListingsService,
      { provide: PrismaService, useValue: makeFakePrisma() },
      {
        provide: StorageService,
        useValue: {
          uploadListingImage: async ({ filename }: any) => {
            storageWrites.push(filename);
            return {
              url: `https://cdn.example/${filename}`,
              provider: 'supabase',
            };
          },
        },
      },
      { provide: APP_GUARD, useClass: RateLimitGuard },
      { provide: APP_FILTER, useClass: ErrorContractFilter },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return { app, tokens: moduleRef.get(TokenService) };
}

/** SOI + SOF0 (800x600) + label bytes: a header-legitimate JPEG. */
function legitJpeg(label = 'maydan-contract-test'): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03]),
    Buffer.alloc(9),
    Buffer.from(label),
  ]);
}

describe('T77 HTTP contract (supertest)', () => {
  let app: INestApplication;
  let tokens: TokenService;
  let userAccess: string;
  let adminAccess: string;

  beforeAll(async () => {
    ({ app, tokens } = await buildApp());
    userAccess = (await tokens.issue('user-1')).accessToken;
    adminAccess = (await tokens.issue('admin-1')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('POST /auth/refresh rotates; reuse of old token revokes session', async () => {
    const issued = await tokens.issue('user-1');
    const rotated = await http()
      .post('/auth/refresh')
      .send({ refreshToken: issued.refreshToken })
      .expect(201);
    expect(rotated.body.accessToken).toBeTruthy();
    expect(rotated.body.refreshToken).toBeTruthy();
    expect(rotated.body.refreshToken).not.toBe(issued.refreshToken);

    const reuse = await http()
      .post('/auth/refresh')
      .send({ refreshToken: issued.refreshToken })
      .expect(401);
    expect(reuse.body.code).toBe('UNAUTHORIZED');
    expect(reuse.body.message).toMatch(/[\u0600-\u06FF]/);
    // Theft response: the rotated token dies with the session too.
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: rotated.body.refreshToken })
      .expect(401);
  });

  it('POST /auth/refresh without token is Arabic 400 contract', async () => {
    const res = await http().post('/auth/refresh').send({}).expect(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(res.body.message).toMatch(/[\u0600-\u06FF]/);
    expect(res.body.requestId).toBeTruthy();
  });

  it('POST /auth/logout revokes; unknown token same success; missing 400', async () => {
    const issued = await tokens.issue('user-1');
    await http()
      .post('/auth/logout')
      .send({ refreshToken: issued.refreshToken })
      .expect(201)
      .expect({ loggedOut: true });
    await http()
      .post('/auth/refresh')
      .send({ refreshToken: issued.refreshToken })
      .expect(401);
    await http()
      .post('/auth/logout')
      .send({ refreshToken: 'never-issued' })
      .expect(201)
      .expect({ loggedOut: true });
    await http().post('/auth/logout').send({}).expect(400);
  });

  it('GET /admin/audit-logs: 401 anon, 403 non-admin, admin filtered page', async () => {
    await http().get('/admin/audit-logs').expect(401);
    await http()
      .get('/admin/audit-logs')
      .set('Authorization', `Bearer ${userAccess}`)
      .expect(403);
    const res = await http()
      .get('/admin/audit-logs?entity=listing&limit=10&offset=0')
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.limit).toBe(10);
    expect(res.body.items[0].action).toBe('listing.active');
    const byAdmin = await http()
      .get('/admin/audit-logs?adminId=admin-1&action=user.ban')
      .set('Authorization', `Bearer ${adminAccess}`)
      .expect(200);
    expect(byAdmin.body.total).toBe(1);
    expect(byAdmin.body.items[0].entity).toBe('user');
  });

  it('POST /listings/:id/images: 401 anon, disguised HTML 400, real JPEG ok', async () => {
    const jpeg = legitJpeg();
    await http()
      .post('/listings/l-1/images')
      .attach('file', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(401);

    const disguised = await http()
      .post('/listings/l-1/images')
      .set('Authorization', `Bearer ${userAccess}`)
      .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'evil.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);
    expect(disguised.body.code).toBe('BAD_REQUEST');

    const ok = await http()
      .post('/listings/l-1/images')
      .set('Authorization', `Bearer ${userAccess}`)
      .attach('file', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(201);
    expect(ok.body.url).toContain('https://cdn.example/');
    expect(ok.body.listingStatus).toBe('active');
  });

  it('T78: legit refresh ok, hammering one token -> Arabic 429 + Retry-After, token never logged', async () => {
    const fresh = await buildApp();
    try {
      const http2 = () => request(fresh.app.getHttpServer());
      const issued = await fresh.tokens.issue('user-1');
      // Legitimate single refresh on 401 must not break.
      const rotated = await http2()
        .post('/auth/refresh')
        .send({ refreshToken: issued.refreshToken })
        .expect(201);
      expect(rotated.body.refreshToken).toBeTruthy();

      const secret = 'hammered-secret-token-value';
      const captured: string[] = [];
      const origOut = process.stdout.write.bind(process.stdout);
      const origErr = process.stderr.write.bind(process.stderr);
      (process.stdout as any).write = (c: any) => (captured.push(String(c)), true);
      (process.stderr as any).write = (c: any) => (captured.push(String(c)), true);
      let limited: any;
      try {
        for (let i = 0; i < 10; i++) {
          await http2().post('/auth/refresh').send({ refreshToken: secret }).expect(401);
        }
        limited = await http2().post('/auth/refresh').send({ refreshToken: secret }).expect(429);
        // Logout has its own fingerprint bucket, same strict cap.
        for (let i = 0; i < 10; i++) {
          await http2().post('/auth/logout').send({ refreshToken: secret }).expect(201);
        }
        await http2().post('/auth/logout').send({ refreshToken: secret }).expect(429);
      } finally {
        (process.stdout as any).write = origOut;
        (process.stderr as any).write = origErr;
      }
      expect(limited.body.code).toBe('TOO_MANY_REQUESTS');
      expect(limited.body.message).toMatch(/[\u0600-\u06FF]/);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(limited.body.retryAfterSec).toBeGreaterThan(0);
      expect(JSON.stringify(limited.body)).not.toContain(secret);
      expect(captured.join('')).not.toContain(secret);
    } finally {
      await fresh.app.close();
    }
  });

  it('T79: huge-dimension tiny PNG -> Arabic 400 before any storage write; legit JPEG writes', async () => {
    const writesBefore = storageWrites.length;
    const bomb = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bomb, 0);
    bomb.writeUInt32BE(13, 8);
    bomb.write('IHDR', 12, 'ascii');
    bomb.writeUInt32BE(60_000, 16);
    bomb.writeUInt32BE(60_000, 20);
    const res = await http()
      .post('/listings/l-1/images')
      .set('Authorization', `Bearer ${userAccess}`)
      .attach('file', bomb, { filename: 'bomb.png', contentType: 'image/png' })
      .expect(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(res.body.message).toMatch(/[\u0600-\u06FF]/);
    expect(storageWrites.length).toBe(writesBefore);

    const ok = await http()
      .post('/listings/l-1/images')
      .set('Authorization', `Bearer ${userAccess}`)
      .attach('file', legitJpeg('t79-legit'), {
        filename: 'ok.jpg',
        contentType: 'image/jpeg',
      })
      .expect(201);
    expect(ok.body.url).toContain('https://cdn.example/');
    expect(storageWrites.length).toBe(writesBefore + 1);
  });
});
