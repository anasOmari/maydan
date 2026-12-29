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
import { NotificationsService } from './notifications.service.js';

@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private notifications: NotificationsService) {}

  // T89: paginated inbox with unreadCount (same shape as the
  // other inboxes; no client consumed the old fixed-50 array).
  @Get('mine')
  mine(@Req() req: any, @Query() query: any) {
    return this.notifications.mine(req.user.sub, query);
  }

  @Post('read-all')
  readAll(@Req() req: any) {
    return this.notifications.markAllRead(req.user.sub);
  }

  @Post(':id/read')
  read(@Req() req: any, @Param('id') id: string) {
    return this.notifications.markRead(req.user.sub, id);
  }

  @Post('push-token')
  pushToken(@Req() req: any, @Body() body: { token: string; platform: string }) {
    return this.notifications.registerPushToken(
      req.user.sub,
      body.token,
      body.platform,
    );
  }
}
