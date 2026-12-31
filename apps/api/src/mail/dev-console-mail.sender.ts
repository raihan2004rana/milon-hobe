import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MailMessage, MailSender } from './mail-sender.interface';

/**
 * Local development mail adapter.
 * NEVER logs raw verification/reset URLs in production.
 */
@Injectable()
export class DevConsoleMailSender implements MailSender {
  private readonly logger = new Logger(DevConsoleMailSender.name);
  private readonly isProduction: boolean;

  constructor(config: ConfigService) {
    this.isProduction = config.get<string>('NODE_ENV') === 'production';
  }

  async send(message: MailMessage): Promise<void> {
    if (this.isProduction) {
      this.logger.warn(
        `Mail delivery skipped: no production MailSender configured for ${message.kind}.`,
      );
      return;
    }

    this.logger.log(
      `[DEV MAIL] kind=${message.kind} subject="${message.subject}" actionUrl=${message.actionUrl}`,
    );
  }
}
