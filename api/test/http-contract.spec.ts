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

describe('T77 HTTP contract (supertest)', () => {
  let app: INestApplication;
  let tokens: TokenService;
  let userAccess: string;
  let adminAccess: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController, AdminController, ListingsController],
      providers: [
        AuthService,
        TokenService,
        AuthGuard,
        AdminService,
        ListingsService,
        { provide: PrismaService, useValue: makeFakePrisma() },
        {
          provide: StorageService,
          useValue: {
            uploadListingImage: async ({ filename }: any) => ({
              url: `https://cdn.example/${filename}`,
              provider: 'supabase',
            }),
          },
        },
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_FILTER, useClass: ErrorContractFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    tokens = moduleRef.get(TokenService);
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
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('maydan-contract-test'),
    ]);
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
});
