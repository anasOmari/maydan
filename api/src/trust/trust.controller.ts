import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { TrustService } from './trust.service.js';

@Controller('trust')
@UseGuards(AuthGuard)
export class TrustController {
  constructor(private trust: TrustService) {}

  @Post('reports')
  report(@Req() req: any, @Body() body: any) {
    return this.trust.report(req.user.sub, body);
  }

  @Post('favorites')
  favorite(@Req() req: any, @Body() body: { listingId: string }) {
    return this.trust.favorite(req.user.sub, body.listingId);
  }

  @Get('favorites')
  favorites(@Req() req: any) {
    return this.trust.favorites(req.user.sub);
  }
}
