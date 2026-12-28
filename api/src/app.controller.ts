import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { AppService } from './app.service.js';
import { buildReadiness, createSharedDbCheck } from './core/health.policy.js';
import { FcmService } from './notifications/fcm.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { StorageService } from './storage/storage.service.js';

@Controller()
export class AppController {
  private readonly checkDb = createSharedDbCheck();
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly fcm: FcmService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /** T67: DB check is timeout-bounded; shape stays backward compatible. */
  @Get('health')
  async health() {
    const db = await this.checkDb(() => this.prisma.isHealthy());
    if (!db.ok) {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'down',
        dbLatencyMs: db.latencyMs,
        dbTimedOut: db.timedOut,
      });
    }
    return {
      status: 'ok',
      database: 'up',
      dbLatencyMs: db.latencyMs,
      services: {
        storage: this.storage.healthStatus(),
        push: this.fcm.healthStatus(),
      },
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * T67: readiness gate for hosting. 200 only when the database
   * answers inside the timeout; optional storage/push degraded is
   * reported, never blocks, and carries no secret/config values.
   */
  @Get('ready')
  async ready() {
    const db = await this.checkDb(() => this.prisma.isHealthy());
    const { ready, body } = buildReadiness({
      db,
      storage: this.storage.healthStatus(),
      push: this.fcm.healthStatus(),
      uptimeSec: process.uptime(),
    });
    if (!ready) throw new ServiceUnavailableException(body);
    return body;
  }
}
