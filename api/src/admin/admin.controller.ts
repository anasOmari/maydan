import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { AdminService } from './admin.service.js';

@Controller('admin')
@UseGuards(AuthGuard)
export class AdminController {
  constructor(private admin: AdminService) {}

  @Get('audit-logs')
  auditLogs(
    @Req() req: any,
    @Query('entity') entity?: string,
    @Query('action') action?: string,
    @Query('adminId') adminId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.admin.auditLogs(req.user.sub, {
      entity, action, adminId, limit, offset,
    });
  }

  @Post('bookings/expire-stale')
  expireStalePendingBookings(@Req() req: any) {
    return this.admin.expireStalePendingBookings(req.user.sub);
  }

  @Get('listings/pending')
  pending(@Req() req: any) {
    return this.admin.pendingListings(req.user.sub);
  }

  @Post('listings/:id/status')
  setStatus(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { status: string },
  ) {
    return this.admin.setListingStatus(req.user.sub, id, body.status);
  }

  @Get('listings/suspicious-price')
  suspiciousPriceListings(@Req() req: any) {
    return this.admin.suspiciousPriceListings(req.user.sub);
  }

  @Post('listings/:id/suspicious-price/resolve')
  resolveSuspiciousPriceListing(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { decision: string },
  ) {
    return this.admin.resolveSuspiciousPriceListing(
      req.user.sub,
      id,
      body?.decision,
    );
  }

  @Get('listings/duplicates')
  duplicateListings(@Req() req: any) {
    return this.admin.duplicateListings(req.user.sub);
  }

  @Post('listings/:id/duplicate/resolve')
  resolveDuplicateListing(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { decision: string },
  ) {
    return this.admin.resolveDuplicateListing(
      req.user.sub,
      id,
      body?.decision,
    );
  }

  @Get('listings/contact-leaks')
  contactLeakListings(@Req() req: any) {
    return this.admin.contactLeakListings(req.user.sub);
  }

  @Post('listings/:id/contact-leak/resolve')
  resolveContactLeakListing(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { decision: string },
  ) {
    return this.admin.resolveContactLeakListing(
      req.user.sub,
      id,
      body?.decision,
    );
  }

  @Get('listings/stolen-photos')
  stolenPhotoListings(@Req() req: any) {
    return this.admin.stolenPhotoListings(req.user.sub);
  }

  @Post('listings/:id/stolen-photo/resolve')
  resolveStolenPhotoListing(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { decision: string },
  ) {
    return this.admin.resolveStolenPhotoListing(
      req.user.sub,
      id,
      body?.decision,
    );
  }

  @Get('reports/open')
  openReports(@Req() req: any) {
    return this.admin.openReports(req.user.sub);
  }

  @Post('reports/:id/resolve')
  resolveReport(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { decision: string },
  ) {
    return this.admin.resolveReport(req.user.sub, id, body?.decision);
  }

  @Get('disputes/open')
  openDisputes(@Req() req: any) {
    return this.admin.openDisputes(req.user.sub);
  }

  @Post('disputes/:id/resolve')
  resolveDispute(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { decision: string },
  ) {
    return this.admin.resolveDispute(req.user.sub, id, body?.decision);
  }

  @Get('users/flagged')
  flaggedUsers(@Req() req: any) {
    return this.admin.flaggedUsers(req.user.sub);
  }

  @Post('users/:id/ban')
  banUser(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { reason: string },
  ) {
    return this.admin.banUser(req.user.sub, id, body?.reason);
  }

  @Post('users/:id/reinstate')
  reinstateUser(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.admin.reinstateUser(req.user.sub, id, body?.reason);
  }
}
