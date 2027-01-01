import { Module } from '@nestjs/common';
import { BlocksModule } from '../blocks/blocks.module';
import { AiProviderRegistry } from './ai/ai-provider.registry';
import { MatchingInsightService } from './matching-insight.service';
import { PersonalityCompatibilityService } from './personality-compatibility.service';
import { PersonalityController } from './personality.controller';
import { PersonalityInsightService } from './personality-insight.service';
import { PersonalityService } from './personality.service';

@Module({
  imports: [BlocksModule],
  controllers: [PersonalityController],
  providers: [
    AiProviderRegistry,
    PersonalityService,
    PersonalityCompatibilityService,
    PersonalityInsightService,
    MatchingInsightService,
  ],
  exports: [
    AiProviderRegistry,
    PersonalityService,
    PersonalityCompatibilityService,
    PersonalityInsightService,
    MatchingInsightService,
  ],
})
export class PersonalityModule {}
