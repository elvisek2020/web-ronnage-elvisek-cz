export { createMailer, mailerOptionsFromConfig } from './mailer';
export { createMailTranslator } from './translate';
export { buildVerificationEmail } from './verification-email';
export { buildPasswordResetEmail } from './password-reset-email';
export { createRecordingMailer, type RecordingMailer } from './recording';
export {
  MAIL_KINDS,
  PASSWORD_RESET_EMAIL_I18N_KEYS,
  SERVER_I18N_KEYS,
  VERIFICATION_EMAIL_I18N_KEYS,
  type MailDelivery,
  type Mailer,
  type MailerOptions,
  type MailKind,
  type MailMessage,
  type MailTranslate,
  type PasswordResetEmailComposer,
  type PasswordResetEmailInput,
  type SmtpOptions,
  type VerificationEmailComposer,
  type VerificationEmailInput,
} from './types';
