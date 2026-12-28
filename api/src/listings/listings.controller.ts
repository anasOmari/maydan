import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { ListingsService } from './listings.service.js';

@Controller('listings')
export class ListingsController {
  constructor(private listings: ListingsService) {}

  @Get()
  browse(@Query() query: any) {
    return this.listings.browse(query);
  }

  @Get('governorates')
  governorates() {
    return this.listings.governorates();
  }

  @UseGuards(AuthGuard)
  @Post()
  create(@Req() req: any, @Body() body: any) {
    return this.listings.create(req.user.sub, body);
  }
}
