import { Module } from '@nestjs/common';
import { Db } from '../db/db.service.js';
import { AppsController } from './apps.controller.js';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';

@Module({ controllers: [EventsController, AppsController], providers: [Db, EventsService] })
export class EventsModule {}
