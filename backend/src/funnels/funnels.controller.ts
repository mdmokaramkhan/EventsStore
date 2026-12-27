import { Body, Controller, createParamDecorator, Delete, type ExecutionContext, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { CurrentUser, type Me } from '../auth/access.js';
import { FunnelsService } from './funnels.service.js';

/** Aborts when the caller disconnects before the answer is sent. */
const ClientGone = createParamDecorator((_: unknown, context: ExecutionContext): AbortSignal => {
  const response = context.switchToHttp().getResponse<ServerResponse>();
  const gone = new AbortController();
  if (response.closed) gone.abort();
  else response.once('close', () => response.writableFinished || gone.abort());
  return gone.signal;
});

@Controller('funnel')
export class FunnelsController {
  constructor(private readonly funnels: FunnelsService) {}

  @Get()
  list(@CurrentUser() me: Me) {
    return this.funnels.list(me);
  }

  @Get(':id')
  get(@Param('id') id: string, @CurrentUser() me: Me) {
    return this.funnels.get(id, me);
  }

  @Post()
  create(@Body() body: unknown, @CurrentUser() me: Me) {
    return this.funnels.create(body, me);
  }

  @Post('run')
  @HttpCode(200)
  run(@Body() body: unknown, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.funnels.run(body, me, gone);
  }

  @Post('dropped')
  @HttpCode(200)
  dropped(@Body() body: unknown, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.funnels.dropped(body, me, gone);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() body: unknown, @CurrentUser() me: Me) {
    return this.funnels.update(id, body, me);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string, @CurrentUser() me: Me) {
    return this.funnels.remove(id, me);
  }
}

/** The pickers of the funnel builder. */
@Controller('app/:id')
export class FunnelPickersController {
  constructor(private readonly funnels: FunnelsService) {}

  @Get('event-names')
  eventNames(@Param('id') id: string, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.funnels.eventNames(id, me, gone);
  }

  @Get('properties')
  properties(@Param('id') id: string, @Query() query: Record<string, unknown>, @CurrentUser() me: Me) {
    return this.funnels.properties(id, query, me);
  }
}
