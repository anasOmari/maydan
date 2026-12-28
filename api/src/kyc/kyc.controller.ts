import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { KycService } from './kyc.service.js';

@Controller('kyc')
@UseGuards(AuthGuard)
export class KycController {
  constructor(private kyc: KycService) {}

  @Get('me')
  me(@Req() req: any) {
    return this.kyc.me(req.user.sub);
  }

  @Post('documents')
  submit(@Req() req: any, @Body() body: any) {
    return this.kyc.submit(req.user.sub, body);
  }

  @Get('admin/pending')
  adminPending(@Req() req: any) {
    return this.kyc.adminPending(req.user.sub);
  }

  @Post('admin/documents/:id/status')
  adminReview(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { status: string },
  ) {
    return this.kyc.adminReview(req.user.sub, id, body.status);
  }
}
