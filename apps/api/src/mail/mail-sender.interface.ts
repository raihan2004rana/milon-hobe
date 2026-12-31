export const MAIL_SENDER = Symbol('MAIL_SENDER');

export interface MailMessage {
  to: string;
  subject: string;
  actionUrl: string;
  kind: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET';
}

export interface MailSender {
  send(message: MailMessage): Promise<void>;
}
