import { Module } from '@nestjs/common';
import { BlocksModule } from '../blocks/blocks.module';
import { MatchingEligibilityService } from './matching-eligibility.service';
import { MatchingHistoryService } from './matching-history.service';
import { MatchingPreferencesService } from './matching-preferences.service';
import { MatchingQueueService } from './matching-queue.service';
import { MatchingReconciliationService } from './matching-reconciliation.service';

/**
 * Internal matching queue & services module (Phase 04 Step 6).
 * Exposes NO HTTP controllers/routes yet (matching APIs belong to Step 7).
 */
@Module({
  imports: [BlocksModule],
  providers: [
    MatchingPreferencesService,
    MatchingEligibilityService,
    MatchingHistoryService,
    MatchingQueueService,
    MatchingReconciliationService,
  ],
  exports: [
    MatchingPreferencesService,
    MatchingEligibilityService,
    MatchingHistoryService,
    MatchingQueueService,
    MatchingReconciliationService,
  ],
})
export class MatchingQueueModule {}
