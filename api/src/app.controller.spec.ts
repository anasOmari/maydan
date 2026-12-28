import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { FcmService } from './notifications/fcm.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { StorageService } from './storage/storage.service.js';

describe('AppController', () => {
  let appController: AppController;
  const prismaMock = { isHealthy: async () => true };
  const storageMock = {
    healthStatus: () => ({ provider: 'supabase' as const, status: 'degraded' as const }),
  };
  const fcmMock = {
    healthStatus: () => ({ provider: 'fcm' as const, status: 'degraded' as const }),
  };

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: StorageService, useValue: storageMock },
        { provide: FcmService, useValue: fcmMock },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });
  });

  describe('health', () => {
    it('should return 200 ok with degraded external services when keys are unset', async () => {
      const res = await appController.health();
      expect(res.status).toBe('ok');
      expect(res.database).toBe('up');
      expect(res.services.storage).toEqual({
        provider: 'supabase',
        status: 'degraded',
      });
      expect(res.services.push).toEqual({
        provider: 'fcm',
        status: 'degraded',
      });
    });
  });
});
