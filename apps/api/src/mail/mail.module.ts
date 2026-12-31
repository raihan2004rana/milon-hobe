import { Global, Module } from '@nestjs/common';
import { DevConsoleMailSender } from './dev-console-mail.sender';
import { MAIL_SENDER } from './mail-sender.interface';

@Global()
@Module({
  providers: [
    {
      provide: MAIL_SENDER,
      useClass: DevConsoleMailSender,
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
