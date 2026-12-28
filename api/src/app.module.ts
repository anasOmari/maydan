import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ErrorContractFilter } from './core/error-contract.filter.js';
import { RequestLogMiddleware } from './core/request-log.middleware.js';
import { securityHeadersHandler } from './core/security-headers.policy.js';
import { RateLimitGuard } from './core/rate-limit.guard.js';
import { AdminModule } from './admin/admin.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { ChatModule } from './chat/chat.module.js';
import { KycModule } from './kyc/kyc.module.js';
import { ListingsModule } from './listings/listings.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';
import { TrustModule } from './trust/trust.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    PrismaModule,
    StorageModule,
    AuthModule,
    UsersModule,
    ListingsModule,
    BookingsModule,
    PaymentsModule,
    AdminModule,
    SubscriptionsModule,
    ChatModule,
    NotificationsModule,
    TrustModule,
    KycModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: RateLimitGuard },
    // T68: one error contract for every thrown error.
    { provide: APP_FILTER, useClass: ErrorContractFilter },
  ],
})
export class AppModule implements NestModule {
  // T71 security headers, then T66 request-id + JSON log line, before guards run.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(securityHeadersHandler, RequestLogMiddleware).forRoutes('*');
  }
}
