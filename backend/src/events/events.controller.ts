import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, type Me, Sender } from '../auth/access.js';
import { parseRequest } from './event-format.js';
import { EventsService } from './events.service.js';
import { parseSearch, readAppId, readParams } from './search-query.js';

@Controller('event')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  /** Stores one event or a batch. `parseRequest` describes the accepted shapes. */
  @Sender()
  @Post()
  async create(@Body() body: unknown, @Headers('x-app-key') key?: string) {
    const appId = await this.events.appIdFor(key);
    const createdAt = new Date();
    const { single, events } = parseRequest(body, key !== undefined, createdAt);
    const stored = await this.events.create(appId, events, createdAt);
    return single ? stored[0] : stored;
  }

  @Post('delete')
  @HttpCode(200)
  deleteMany(@Body() body: any, @CurrentUser() me: Me) {
    const ids: unknown = body?.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 10_000 || !ids.every((id) => typeof id === 'string')) {
      throw new BadRequestException('ids must be a list of 1 to 10000 event ids');
    }
    return this.events.removeMany(ids, me.id);
  }

  @Get()
  findAll(@CurrentUser() me: Me) {
    return this.events.findAll(me.id);
  }

  // `search` and `fields` must stay above `:id`.
  @Get('search')
  search(@Query() query: Record<string, unknown>, @CurrentUser() me: Me) {
    return this.events.search(parseSearch(query), me.id);
  }

  @Get('fields')
  fields(@Query() query: Record<string, unknown>, @CurrentUser() me: Me) {
    return this.events.fields(me.id, readAppId(readParams(query, ['appId']).appId));
  }

  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() me: Me) {
    return this.events.findOne(id, me.id);
  }

  /** DELETE /event -> clear all of mine. ?appId= clears one app. ?ids=a,b deletes those. */
  @Delete()
  @HttpCode(200)
  removeMany(@Query() query: Record<string, unknown>, @CurrentUser() me: Me) {
    const { ids, appId } = readParams(query, ['ids', 'appId']);
    if (ids === undefined) return this.events.clear(me.id, readAppId(appId));
    if (appId !== undefined) throw new BadRequestException('Send ids or appId, not both');
    return this.events.removeMany(ids.split(',').filter(Boolean), me.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() me: Me) {
    return this.events.remove(id, me.id);
  }
}
