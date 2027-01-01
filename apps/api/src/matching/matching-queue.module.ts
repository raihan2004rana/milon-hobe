import { Module } from '@nestjs/common';
import { BlocksModule } from '../blocks/blocks.module';
import { MatchingEligibilityService } from './matching-eligibility.service';
import { MatchingHistoryService } from './matching-history.service';
import { MatchingPreferencesService } from './matching-preferences.service';
import { MatchingQueueService } from './matching-queue.service';
import { MatchingReconciliationService } from './matching-reconciliation.service';
import { MatchingWorkerService } from './matching-worker.service';

/**
 * Internal matching queue, reconciliation, and worker services module.
 * Exposes NO HTTP controllers/routes (HTTP endpoints live in MatchingModule).
 */
@Module({
  imports: [BlocksModule],
  providers: [
    MatchingPreferencesService,
    MatchingEligibilityService,
    MatchingHistoryService,
    MatchingQueueService,
    MatchingReconciliationService,
    MatchingWorkerService,
  ],
  exports: [
    MatchingPreferencesService,
    MatchingEligibilityService,
    MatchingHistoryService,
    MatchingQueueService,
    MatchingReconciliationService,
    MatchingWorkerService,
  ],
})
export class MatchingQueueModule {}
