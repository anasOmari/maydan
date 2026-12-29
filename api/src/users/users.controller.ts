import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { UsersService } from './users.service.js';

@Controller('users')
@UseGuards(AuthGuard)
export class UsersController {
    constructor(private users: UsersService) { }

    @Get('me')
    me(@Req() req: any) {
        return this.users.me(req.user.sub);
    }

    // T83: delete my account (soft delete, sessions revoked).
    @Post('me/delete')
    deleteMe(@Req() req: any) {
        return this.users.deleteMe(req.user.sub);
    }

    @Post('me/roles')
    addRole(@Req() req: any, @Body() body: { code: string }) {
        return this.users.addRole(req.user.sub, body.code);
    }
}