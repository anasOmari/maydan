import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { PaymentsService } from './payments.service.js';

@Controller('payments')
@UseGuards(AuthGuard)
export class PaymentsController {
  constructor(private payments: PaymentsService) {}

  @Post('pay-booking')
  pay(@Req() req: any, @Body() body: { bookingId: string }) {
    return this.payments.payBooking(req.user.sub, body.bookingId);
  }
}
