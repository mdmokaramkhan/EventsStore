import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ServerResponse } from 'node:http';

/** Aborts when the caller disconnects before the answer is sent. For `Db.report`. */
export const ClientGone = createParamDecorator((_: unknown, context: ExecutionContext): AbortSignal => {
  const response = context.switchToHttp().getResponse<ServerResponse>();
  const gone = new AbortController();
  if (response.closed) gone.abort();
  else response.once('close', () => response.writableFinished || gone.abort());
  return gone.signal;
});
