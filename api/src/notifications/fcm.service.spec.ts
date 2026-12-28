import { FcmService } from './fcm.service.js';

describe('FcmService', () => {
  const originalJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const originalProject = process.env.FIREBASE_PROJECT_ID;
  const originalEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const originalKey = process.env.FIREBASE_PRIVATE_KEY;

  afterEach(() => {
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = originalJson;
    process.env.FIREBASE_PROJECT_ID = originalProject;
    process.env.FIREBASE_CLIENT_EMAIL = originalEmail;
    process.env.FIREBASE_PRIVATE_KEY = originalKey;
  });

  it('no-ops cleanly when Firebase credentials are not configured', async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;

    const service = new FcmService();
    expect(service.isConfigured).toBe(false);
    const sent = await service.send({
      token: 'dummy-device-token',
      title: 'Test',
      body: 'Body',
    });
    expect(sent).toBe(false);
  });
});
