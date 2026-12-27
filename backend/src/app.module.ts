import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { DbModule } from './db/db.module.js';
import { EventsModule } from './events/events.module.js';
import { FunnelsModule } from './funnels/funnels.module.js';

@Module({ imports: [DbModule, AuthModule, EventsModule, FunnelsModule] })
export class AppModule {}
