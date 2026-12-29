import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '../auth/auth.guard.js';
import { ListingsService, type UploadedImageFile } from './listings.service.js';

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

  // T87: owner listings inbox, all statuses. Declared before
  // ':id' so "mine" is never captured as a listing id.
  @UseGuards(AuthGuard)
  @Get('mine')
  mine(@Req() req: any, @Query() query: any) {
    return this.listings.mine(req.user.sub, query);
  }

  // T86: public listing detail (active only, Arabic 404 otherwise).
  @Get(':id')
  detail(@Param('id') id: string) {
    return this.listings.detail(id);
  }

  @UseGuards(AuthGuard)
  @Post()
  create(@Req() req: any, @Body() body: any) {
    return this.listings.create(req.user.sub, body);
  }

  // T81: owner deactivate/delete own listing (soft delete, idempotent).
  @UseGuards(AuthGuard)
  @Post(':id/deactivate')
  @Delete(':id')
  deactivate(@Req() req: any, @Param('id') id: string) {
    return this.listings.deactivate(req.user.sub, id);
  }

  @UseGuards(AuthGuard)
  @Patch(':id/price')
  updatePrice(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    return this.listings.updatePrice(req.user.sub, id, body);
  }

  @UseGuards(AuthGuard)
  @Post(':id/images')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  uploadImage(
    @Req() req: any,
    @Param('id') id: string,
    @UploadedFile() file: UploadedImageFile,
    @Body('ocrText') ocrText?: string,
  ) {
    return this.listings.uploadImage(req.user.sub, id, file, ocrText);
  }
}
