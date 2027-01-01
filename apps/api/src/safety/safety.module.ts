import { Module } from '@nestjs/common';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';
import { ModerationTriageService } from './moderation-triage.service';
import { SafetyController } from './safety.controller';
import { SafetyService } from './safety.service';

@Module({
  controllers: [SafetyController, ModerationController],
  providers: [SafetyService, ModerationService, ModerationTriageService],
  exports: [SafetyService, ModerationService],
})
export class SafetyModule {}
