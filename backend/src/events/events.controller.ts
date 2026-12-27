import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Query } from '@nestjs/common';
import { parseRequest } from './event-format.js';
import { EventsService } from './events.service.js';
import { parseSearch, readAppId, readParams } from './search-query.js';

@Controller('event')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  /** Stores one event or a batch. `parseRequest` describes the accepted shapes. */
  @Post()
  async create(@Body() body: unknown, @Headers('x-app-key') key?: string) {
    const appId = await this.events.appIdFor(key);
    const createdAt = new Date();
    const { single, events } = parseRequest(body, key !== undefined, createdAt);
    const stored = await this.events.create(appId, events, createdAt);
    return single ? stored[0] : stored;
  }

  @Get()
  findAll() {
    return this.events.findAll();
  }

  // `search` and `fields` must stay above `:id`.
  @Get('search')
  search(@Query() query: Record<string, unknown>) {
    return this.events.search(parseSearch(query));
  }

  @Get('fields')
  fields(@Query() query: Record<string, unknown>) {
    return this.events.fields(readAppId(readParams(query, ['appId']).appId));
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.events.findOne(id);
  }

  /** DELETE /event -> clear all. ?appId= clears one app. ?ids=a,b deletes those. */
  @Delete()
  @HttpCode(200)
  removeMany(@Query() query: Record<string, unknown>) {
    const { ids, appId } = readParams(query, ['ids', 'appId']);
    if (ids === undefined) return this.events.clear(readAppId(appId));
    if (appId !== undefined) throw new BadRequestException('Send ids or appId, not both');
    return this.events.removeMany(ids.split(',').filter(Boolean));
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.events.remove(id);
  }
}
