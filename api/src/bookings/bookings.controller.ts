import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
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

  @Post(':id/cancel')
  cancel(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.bookings.cancel(req.user.sub, id, body);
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
