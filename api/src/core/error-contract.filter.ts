import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import { normalizeError } from './error-contract.policy.js';
import {
  REQUEST_ID_HEADER,
  resolveRequestId,
  sanitizePath,
} from './request-log.policy.js';

/** T68: every thrown error leaves in the one contract shape. */
@Catch()
export class ErrorContractFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest();
    const res = ctx.getResponse();
    const requestId = resolveRequestId(req.requestId ?? req.headers?.[REQUEST_ID_HEADER]);
    req.requestId = requestId;
    res.setHeader?.(REQUEST_ID_HEADER, requestId);
    const isHttp = exception instanceof HttpException;
    const status = isHttp ? exception.getStatus() : 500;
    const response = isHttp ? exception.getResponse() : undefined;
    if (status >= 500) {
      // Server-side only, name + id: enough to find the request log
      // line, never the message (may carry config/secret fragments).
      process.stderr.write(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'error',
          msg: 'exception',
          requestId,
          status,
          errorName:
            exception instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,40}(Error|Exception)$/.test(exception.name)
              ? exception.name
              : 'UnknownError',
        }) + '\n',
      );
    }
    res
      .status(status)
      .json(
        normalizeError(status, response, {
          requestId,
          path: sanitizePath(req.originalUrl ?? req.url ?? req.path ?? '/'),
        }),
      );
  }
}
