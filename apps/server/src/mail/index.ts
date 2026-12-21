export { createMailer, mailerOptionsFromConfig } from './mailer';
export { createMailTranslator } from './translate';
export { buildVerificationEmail } from './verification-email';
export { createRecordingMailer, type RecordingMailer } from './recording';
export {
  MAIL_KINDS,
  VERIFICATION_EMAIL_I18N_KEYS,
  type MailDelivery,
  type Mailer,
  type MailerOptions,
  type MailKind,
  type MailMessage,
  type MailTranslate,
  type SmtpOptions,
  type VerificationEmailComposer,
  type VerificationEmailInput,
} from './types';
