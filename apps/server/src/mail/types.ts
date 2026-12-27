/**
 * Mail contracts (M4.1, ADR 0011, docs/milestones/M4.1.md §6). FROZEN for the build phase: the
 * server-auth writer codes against `Mailer`, `MailMessage` and `VerificationEmailComposer`; the
 * server-mail writer implements them in this folder.
 */
import type { SmtpSecurity } from '../config';

/** Kinds of e-mails the server sends (metric label `kind`). P1 adds `reset_password`. */
export const MAIL_KINDS = ['verify_email', 'reset_password'] as const;
export type MailKind = (typeof MAIL_KINDS)[number];

/** A rendered e-mail: multipart/alternative text + HTML, Czech. */
export interface MailMessage {
  readonly kind: MailKind;
  /** Recipient (normalised e-mail of the account). Never logged in full. */
  readonly to: string;
  readonly subject: string;
  /** text/plain part (UTF-8). */
  readonly text: string;
  /** text/html part (UTF-8, tables + inline styles, `color-scheme: light`). */
  readonly html: string;
  /**
   * The action link inside the mail (the verification URL with the token). Only the development
   * log transport prints it; the SMTP transport ignores it and it is never logged in production.
   */
  readonly actionUrl: string;
}

/** How a message left the process. */
export type MailDelivery = 'smtp' | 'logged' | 'skipped';

export interface Mailer {
  /** `smtp`: real delivery; `log`: development only, logs the action link at info; `disabled`: drops mails. */
  readonly transport: 'smtp' | 'log' | 'disabled';
  /**
   * Sends one message. Resolves with how it was delivered; rejects when the SMTP server refuses it
   * or is unreachable (the caller logs the error; the rejection never contains the message body).
   */
  send(message: MailMessage): Promise<MailDelivery>;
  /** `smtp`: one connection + EHLO (+ AUTH) check (nodemailer `verify()`); other transports: true. Never throws. */
  verifyConnection(): Promise<boolean>;
  /** Closes pooled connections (no-op without a pool). */
  close(): void;
}

export interface SmtpOptions {
  readonly host: string;
  readonly port: number;
  readonly security: SmtpSecurity;
  /** Undefined = no AUTH. */
  readonly user?: string;
  readonly password?: string;
  /** Sender address (SMTP_FROM). */
  readonly from: string;
  /** Sender display name (SMTP_FROM_NAME). */
  readonly fromName: string;
  /** SMTP_VALIDATE_CERTS. */
  readonly verifyCert: boolean;
}

export type MailerOptions =
  | { readonly kind: 'smtp'; readonly smtp: SmtpOptions }
  /** NODE_ENV !== production and no SMTP_HOST: log the action link (info), send nothing. */
  | { readonly kind: 'log' }
  /** Production without SMTP_HOST (only possible with EMAIL_VERIFICATION_REQUIRED=false). */
  | { readonly kind: 'disabled' };

/** Input of the verification e-mail. */
export interface VerificationEmailInput {
  readonly to: string;
  /** `emailVerificationLink(PUBLIC_BASE_URL, token)`. */
  readonly link: string;
  /** EMAIL_VERIFICATION_TTL_S (the e-mail states the expiry in hours or minutes). */
  readonly ttlS: number;
  /**
   * G1: the character of the guest who asked. Nobody reserves an address, so two guests may name the same one, and its owner has to tell his
   * mail from the one of a stranger.
   */
  readonly character?: string;
}

/** Renders the verification e-mail (bound to the i18n catalog in index.ts). */
export type VerificationEmailComposer = (input: VerificationEmailInput) => MailMessage;

/** Input of the password reset e-mail (P1, ADR 0018, docs/milestones/P1.md §3.6). */
export interface PasswordResetEmailInput {
  readonly to: string;
  /** `passwordResetLink(PUBLIC_BASE_URL, token)`. */
  readonly link: string;
  /** PASSWORD_RESET_TTL_S (the e-mail states the expiry in hours or minutes). */
  readonly ttlS: number;
}

/** Renders the password reset e-mail (`kind: 'reset_password'`, bound to the catalog in index.ts). */
export type PasswordResetEmailComposer = (input: PasswordResetEmailInput) => MailMessage;

/** ICU MessageFormat lookup for server-rendered texts (content/i18n/cs.yaml). */
export type MailTranslate = (key: string, params?: Record<string, string | number>) => string;

/**
 * i18n keys the verification e-mail uses. Defined once in `@ronnage/content-schema`, which
 * content-build also uses to require them in content/i18n/cs.yaml.
 */
export {
  PASSWORD_RESET_EMAIL_I18N_KEYS,
  SERVER_I18N_KEYS,
  VERIFICATION_EMAIL_I18N_KEYS,
} from '@ronnage/content-schema';
