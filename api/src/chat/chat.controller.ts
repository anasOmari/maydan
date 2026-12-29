import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { ChatService } from './chat.service.js';

@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  constructor(private chat: ChatService) {}

  // T82: chat inbox (my conversations, newest first, unread counts).
  @Get()
  inbox(@Req() req: any, @Query() query: any) {
    return this.chat.inbox(req.user.sub, query);
  }

  @Post(':id/read')
  markRead(@Req() req: any, @Param('id') id: string) {
    return this.chat.markRead(req.user.sub, id);
  }

  @Post('start')
  start(@Req() req: any, @Body() body: { listingId: string }) {
    return this.chat.start(req.user.sub, body.listingId);
  }

  @Post(':id/messages')
  send(@Req() req: any, @Param('id') id: string, @Body() body: { text: string }) {
    return this.chat.send(req.user.sub, id, body.text);
  }

  @Get(':id/messages')
  messages(@Req() req: any, @Param('id') id: string) {
    return this.chat.messages(req.user.sub, id);
  }
}
