import { FcmService } from './fcm.service.js';

describe('FcmService', () => {
  const originalJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const originalProject = process.env.FIREBASE_PROJECT_ID;
  const originalEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const originalKey = process.env.FIREBASE_PRIVATE_KEY;

  afterEach(() => {
    if (originalJson === undefined)
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = originalJson;
    if (originalProject === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = originalProject;
    if (originalEmail === undefined) delete process.env.FIREBASE_CLIENT_EMAIL;
    else process.env.FIREBASE_CLIENT_EMAIL = originalEmail;
    if (originalKey === undefined) delete process.env.FIREBASE_PRIVATE_KEY;
    else process.env.FIREBASE_PRIVATE_KEY = originalKey;
  });

  it('reports degraded health and returns clean degraded result when credentials are missing', async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;

    const service = new FcmService();
    expect(service.isConfigured).toBe(false);
    expect(service.healthStatus()).toEqual({
      provider: 'fcm',
      status: 'degraded',
    });
    const result = await service.send({
      token: 'dummy-device-token',
      title: 'Test',
      body: 'Body',
    });
    expect(result).toEqual({
      sent: false,
      status: 'degraded',
      message: 'Push notification service is currently unavailable',
    });
  });
});
