import { ServiceUnavailableException } from '@nestjs/common';
import { StorageService } from './storage.service.js';

describe('StorageService', () => {
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalCdn = process.env.SUPABASE_CDN_URL;

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalUrl;
    if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
    if (originalCdn === undefined) delete process.env.SUPABASE_CDN_URL;
    else process.env.SUPABASE_CDN_URL = originalCdn;
  });

  it('reports degraded health and throws clean 503 when env vars are missing', async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const service = new StorageService();
    expect(service.isSupabaseConfigured).toBe(false);
    expect(service.healthStatus()).toEqual({
      provider: 'supabase',
      status: 'degraded',
    });
    await expect(
      service.uploadListingImage({
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        filename: 'test.png',
        contentType: 'image/png',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('reports ready health when env vars are provided', () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    const service = new StorageService();
    expect(service.isSupabaseConfigured).toBe(true);
    expect(service.healthStatus()).toEqual({
      provider: 'supabase',
      status: 'ready',
    });
  });

  it('prefers SUPABASE_CDN_URL for public image links when configured', () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_CDN_URL = 'https://cdn.sooqflare.com';
    const service = new StorageService();
    expect(service.publicUrlForObject('listings/a.webp')).toBe(
      'https://cdn.sooqflare.com/storage/v1/object/public/listing-images/listings/a.webp',
    );
  });
});
