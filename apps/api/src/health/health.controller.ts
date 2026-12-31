import { Controller, Get } from '@nestjs/common';
import { HealthResponse } from '@milon-hobe/shared';
import { Public } from '../common/decorators/auth.decorators';
import { HealthService, type ReadinessResponse } from './health.service';

@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  check(): HealthResponse {
    return this.healthService.getHealth();
  }

  @Get('ready')
  ready(): Promise<ReadinessResponse> {
    return this.healthService.getReadiness();
  }
}
