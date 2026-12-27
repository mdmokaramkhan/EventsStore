import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser, type Me } from '../auth/access.js';
import { ClientGone } from '../db/client-gone.js';
import { JourneysService } from './journeys.service.js';

@Controller('journey')
export class JourneysController {
  constructor(private readonly journeys: JourneysService) {}

  @Get('find')
  find(@Query() query: Record<string, unknown>, @CurrentUser() me: Me) {
    return this.journeys.find(query, me);
  }

  @Get('person')
  person(@Query() query: Record<string, unknown>, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.journeys.person(query, me, gone);
  }

  @Get('sessions')
  sessions(@Query() query: Record<string, unknown>, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.journeys.sessions(query, me, gone);
  }

  @Get('session-events')
  sessionEvents(@Query() query: Record<string, unknown>, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.journeys.sessionEvents(query, me, gone);
  }

  @Post('paths')
  @HttpCode(200)
  paths(@Body() body: unknown, @CurrentUser() me: Me, @ClientGone() gone: AbortSignal) {
    return this.journeys.paths(body, me, gone);
  }
}
