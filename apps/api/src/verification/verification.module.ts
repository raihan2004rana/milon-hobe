import { Module } from '@nestjs/common';
import { VerificationController } from './verification.controller';
import { VerificationProviderRegistry } from './verification-provider.registry';
import { VerificationService } from './verification.service';

@Module({
  controllers: [VerificationController],
  providers: [VerificationProviderRegistry, VerificationService],
  exports: [VerificationService, VerificationProviderRegistry],
})
export class VerificationModule {}
