import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { SessionRateLimitGuard } from './session-rate-limit.guard.js';
import { TokenService } from './token.service.js';

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService, private tokens: TokenService) { }

  @Post('otp/request')
  request(@Body() body: { phone: string }) {
    return this.auth.requestOtp(body.phone);
  }

  @Post('otp/verify')
  verify(@Body() body: { phone: string; code: string }) {
    return this.auth.verifyOtp(body.phone, body.code);
  }

  // T78: strict per-IP + token-fingerprint cap (see session-abuse.policy).
  @UseGuards(SessionRateLimitGuard)
  @Post('refresh')
  refresh(@Body() body: { refreshToken?: string }) {
    return this.tokens.refresh(body?.refreshToken);
  }

  @UseGuards(SessionRateLimitGuard)
  @Post('logout')
  logout(@Body() body: { refreshToken?: string }) {
    return this.tokens.logout(body?.refreshToken);
  }

  @UseGuards(AuthGuard)
  @Get('me')
  me(@Req() req: any) {
    return { userId: req.user.sub };
  }
}