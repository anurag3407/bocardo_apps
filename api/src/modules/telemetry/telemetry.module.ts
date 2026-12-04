import { Module } from '@nestjs/common';
import { BusinessEventsService } from './business-events.service';
import { ConsentController } from './consent.controller';
import { ConsentService } from './consent.service';

/** Consent records and server-side analytics events. */
@Module({
  controllers: [ConsentController],
  providers: [ConsentService, BusinessEventsService],
})
export class TelemetryModule {}
