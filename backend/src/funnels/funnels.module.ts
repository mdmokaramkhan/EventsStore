import { Module } from '@nestjs/common';
import { FunnelPickersController, FunnelsController } from './funnels.controller.js';
import { FunnelsService } from './funnels.service.js';

@Module({ controllers: [FunnelsController, FunnelPickersController], providers: [FunnelsService] })
export class FunnelsModule {}
