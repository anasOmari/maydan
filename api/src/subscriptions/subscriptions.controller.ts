import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private subs: SubscriptionsService) {}

  @Get('plans')
  plans() {
    return this.subs.plans();
  }

  @UseGuards(AuthGuard)
  @Post()
  subscribe(@Req() req: any, @Body() body: { planCode: string }) {
    return this.subs.subscribe(req.user.sub, body.planCode);
  }

  @UseGuards(AuthGuard)
  @Get('mine')
  mine(@Req() req: any) {
    return this.subs.mine(req.user.sub);
  }
}
