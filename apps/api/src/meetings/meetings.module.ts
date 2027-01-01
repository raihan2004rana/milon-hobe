import { Module } from '@nestjs/common';
import { VerificationModule } from '../verification/verification.module';
import { EmergencyContactsController } from './emergency-contacts.controller';
import { EmergencyContactsService } from './emergency-contacts.service';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';

@Module({
  imports: [VerificationModule],
  controllers: [MeetingsController, EmergencyContactsController],
  providers: [MeetingsService, EmergencyContactsService],
  exports: [MeetingsService, EmergencyContactsService],
})
export class MeetingsModule {}
