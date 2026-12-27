import { Controller, Get } from '@nestjs/common';
import { EventsService } from './events.service.js';

@Controller('app')
export class AppsController {
  constructor(private readonly events: EventsService) {}

  /** App names for the dashboard filter. Never returns keys. */
  @Get()
  findAll() {
    return this.events.apps();
  }
}
