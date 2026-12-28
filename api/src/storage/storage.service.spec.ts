import { StorageService } from './storage.service.js';

describe('StorageService', () => {
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  afterEach(() => {
    process.env.SUPABASE_URL = originalUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
  });

  it('reports Supabase unconfigured when env vars are missing', () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const service = new StorageService();
    expect(service.isSupabaseConfigured).toBe(false);
  });

  it('reports Supabase configured when env vars are provided', () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    const service = new StorageService();
    expect(service.isSupabaseConfigured).toBe(true);
  });
});
