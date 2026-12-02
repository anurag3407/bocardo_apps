import { Module } from '@nestjs/common';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';
import { VoipController } from './voip.controller';
import { VoipService } from './voip.service';

@Module({
  controllers: [CallsController, VoipController],
  providers: [CallsService, VoipService],
  exports: [VoipService],
})
export class CallsModule {}
