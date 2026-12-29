import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { SessionRateLimitGuard } from './session-rate-limit.guard.js';
import { TokenService } from './token.service.js';

@Module({
  controllers: [AuthController],
  // SessionRateLimitGuard as a provider: one shared limiter instance
  // for refresh+logout (single per-IP bucket across both).
  providers: [AuthService, TokenService, AuthGuard, SessionRateLimitGuard],
  exports: [TokenService, AuthGuard],
})
export class AuthModule { }