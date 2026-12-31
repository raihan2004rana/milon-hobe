import { Module } from '@nestjs/common';
import { BlocksModule } from '../blocks/blocks.module';
import { MatchingController } from './matching.controller';
import { MatchingQueueModule } from './matching-queue.module';
import { MatchingSessionService } from './matching-session.service';

@Module({
  imports: [BlocksModule, MatchingQueueModule],
  controllers: [MatchingController],
  providers: [MatchingSessionService],
  exports: [MatchingSessionService],
})
export class MatchingModule {}
