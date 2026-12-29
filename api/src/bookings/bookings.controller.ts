import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { BookingsService } from './bookings.service.js';

@Controller('bookings')
@UseGuards(AuthGuard)
export class BookingsController {
  constructor(private bookings: BookingsService) {}

  @Post()
  create(@Req() req: any, @Body() body: any) {
    return this.bookings.create(req.user.sub, body);
  }

  @Get('mine')
  mine(@Req() req: any) {
    return this.bookings.mine(req.user.sub);
  }

  // T84: seller bookings inbox (bookings on my listings).
  @Get('seller')
  sellerInbox(@Req() req: any, @Query() query: any) {
    return this.bookings.sellerInbox(req.user.sub, query);
  }

  @Get('delegate/tasks')
  delegateTasks(@Req() req: any) {
    return this.bookings.delegateTasks(req.user.sub);
  }

  // T88: booking detail for participants only (customer, listing
  // seller, or delegate). Declared after mine/seller/delegate/tasks
  // so those literal routes are never captured as a booking id.
  @Get(':id')
  detail(@Req() req: any, @Param('id') id: string) {
    return this.bookings.detail(req.user.sub, id);
  }

  @Post(':id/assign-delegate')
  assignDelegate(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { delegateId: string },
  ) {
    return this.bookings.assignDelegate(req.user.sub, id, body?.delegateId);
  }

  @Post(':id/delegate/accept')
  acceptDelegateTask(@Req() req: any, @Param('id') id: string) {
    return this.bookings.acceptDelegateTask(req.user.sub, id);
  }

  @Post(':id/delegate/complete')
  completeDelegateTask(@Req() req: any, @Param('id') id: string) {
    return this.bookings.completeDelegateTask(req.user.sub, id);
  }

  @Get(':id/cancel-preview')
  cancelPreview(@Req() req: any, @Param('id') id: string) {
    return this.bookings.cancelPreview(req.user.sub, id);
  }

  @Post(':id/cancel')
  cancel(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.bookings.cancel(req.user.sub, id, body);
  }

  @Post(':id/dispute')
  openDispute(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.bookings.openDispute(req.user.sub, id, body);
  }

  @Post(':id/complete')
  complete(@Req() req: any, @Param('id') id: string) {
    return this.bookings.complete(req.user.sub, id);
  }

  @Post(':id/review')
  review(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.bookings.review(req.user.sub, id, body);
  }
}
