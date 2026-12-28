import {
    CanActivate,
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { TokenService } from './token.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
    constructor(private tokens: TokenService) { }

    canActivate(ctx: ExecutionContext) {
        const req = ctx.switchToHttp().getRequest();
        const header = req.headers.authorization || '';
        const token = header.replace('Bearer ', '');
        if (!token) throw new UnauthorizedException();
        try {
            req.user = this.tokens.verifyAccess(token);
            return true;
        } catch {
            throw new UnauthorizedException();
        }
    }
}