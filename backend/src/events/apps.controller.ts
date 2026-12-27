import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { AdminOnly, CurrentUser, type Me } from '../auth/access.js';
import { AppsService } from './apps.service.js';
import { parseRequest } from './event-format.js';
import { EventsService } from './events.service.js';

@Controller('app')
export class AppsController {
  constructor(
    private readonly apps: AppsService,
    private readonly events: EventsService,
  ) {}

  @Get()
  list(@CurrentUser() me: Me) {
    return this.apps.list(me);
  }

  @Post()
  create(@Body() body: any, @CurrentUser() me: Me) {
    return this.apps.create(body?.name, me);
  }

  @Post(':id/key')
  @HttpCode(200)
  replaceKey(@Param('id') id: string, @CurrentUser() me: Me) {
    return this.apps.replaceKey(id, me);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  revokeKey(@Param('id') id: string, @CurrentUser() me: Me) {
    return this.apps.revokeKey(id, me);
  }

  @AdminOnly()
  @Put(':id/owner')
  assign(@Param('id') id: string, @Body() body: any, @CurrentUser() me: Me) {
    return this.apps.assign(id, body?.ownerId, me);
  }

  /** The dashboard's "New event": read like `POST /event` without a key, stored in this app. */
  @Post(':id/event')
  async createEvent(@Param('id') id: string, @Body() body: unknown, @CurrentUser() me: Me) {
    await this.apps.checkOwner(id, me);
    const createdAt = new Date();
    const { single, events } = parseRequest(body, false, createdAt);
    const stored = await this.events.create(id, events, createdAt);
    return single ? stored[0] : stored;
  }
}
