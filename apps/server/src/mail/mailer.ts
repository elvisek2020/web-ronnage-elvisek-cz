/**
 * Mail transports (M4.1, ADR 0011 §6, docs/milestones/M4.1.md §6.2): nodemailer SMTP, the
 * development log transport and the disabled transport.
 *
 * Secrets: nodemailer's own logger/debug output stays off (it would print the message body with
 * the action link token), SMTP_PASSWORD is never logged, and delivery errors are replaced by a
 * sanitized `MailDeliveryError` (code + SMTP status only) before anything sees them.
 */
import { isIP } from 'node:net';
import { createTransport } from 'nodemailer';
import { smtpSecurityOf, type Config } from '../config';
import type { Logger } from '../logger';
import type { MailDelivery, Mailer, MailerOptions, MailMessage, SmtpOptions } from './types';

/** TCP connect timeout of the SMTP transport. */
export const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
/** Wait for the server greeting after connecting. */
export const SMTP_GREETING_TIMEOUT_MS = 10_000;
/** Idle socket timeout during a transaction. */
export const SMTP_SOCKET_TIMEOUT_MS = 20_000;
/** Oldest TLS version accepted for STARTTLS / implicit TLS. */
export const SMTP_MIN_TLS_VERSION = 'TLSv1.2';

/** Masks the local part of an address for logs: `hrac@example.test` → `h***@example.test`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}

/** nodemailer/Node error codes look like `EAUTH`, `ECONNREFUSED`, `ERR_TLS_CERT_ALTNAME_INVALID`. */
const SAFE_ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

/**
 * A failed SMTP delivery or connection check, reduced to what is safe to log: the error code and
 * the numeric SMTP status. Deliberately no `cause`, no server response text (it may echo the
 * recipient or parts of the message), no credentials and no message body.
 */
export class MailDeliveryError extends Error {
  override name = 'MailDeliveryError';
  readonly code?: string;
  readonly responseCode?: number;

  constructor(code?: string, responseCode?: number) {
    const details = [code, responseCode].filter((part) => part !== undefined).join(', ');
    super(details ? `SMTP delivery failed (${details})` : 'SMTP delivery failed');
    if (code !== undefined) this.code = code;
    if (responseCode !== undefined) this.responseCode = responseCode;
  }

  /** Builds the sanitized error from whatever nodemailer (or the socket) threw. */
  static from(error: unknown): MailDeliveryError {
    if (error instanceof MailDeliveryError) return error;
    const source = (typeof error === 'object' && error !== null ? error : {}) as {
      code?: unknown;
      responseCode?: unknown;
    };
    const code =
      typeof source.code === 'string' && SAFE_ERROR_CODE.test(source.code)
        ? source.code
        : undefined;
    const responseCode =
      typeof source.responseCode === 'number' &&
      Number.isInteger(source.responseCode) &&
      source.responseCode >= 100 &&
      source.responseCode <= 599
        ? source.responseCode
        : undefined;
    return new MailDeliveryError(code, responseCode);
  }
}

/**
 * SMTP_* config → transport choice. Never throws for a validated config (`loadConfig` guarantees
 * SMTP_FROM whenever SMTP_HOST is set and forbids a password without a user).
 */
export function mailerOptionsFromConfig(
  config: Pick<
    Config,
    | 'NODE_ENV'
    | 'SMTP_HOST'
    | 'SMTP_PORT'
    | 'SMTP_USE_TLS'
    | 'SMTP_USER'
    | 'SMTP_PASSWORD'
    | 'SMTP_FROM'
    | 'SMTP_FROM_NAME'
    | 'SMTP_VALIDATE_CERTS'
  >,
): MailerOptions {
  if (config.SMTP_HOST !== undefined) {
    if (config.SMTP_FROM === undefined) {
      // Unreachable after loadConfig (ConfigSchema requires SMTP_FROM with SMTP_HOST).
      throw new Error('SMTP_FROM is required when SMTP_HOST is set');
    }
    const user = config.SMTP_USER;
    const smtp: SmtpOptions = {
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      security: smtpSecurityOf(config.SMTP_USE_TLS, config.SMTP_PORT),
      ...(user !== undefined ? { user, password: config.SMTP_PASSWORD ?? '' } : {}),
      from: config.SMTP_FROM,
      fromName: config.SMTP_FROM_NAME,
      verifyCert: config.SMTP_VALIDATE_CERTS,
    };
    return { kind: 'smtp', smtp };
  }
  if (config.NODE_ENV !== 'production') return { kind: 'log' };
  return { kind: 'disabled' };
}

/**
 * Creates the mailer. Throws for `{ kind: 'log' }` when `nodeEnv` is production (defence in
 * depth: the link carries a token and must never reach production logs).
 */
export function createMailer(
  options: MailerOptions,
  logger: Logger,
  nodeEnv: Config['NODE_ENV'],
): Mailer {
  switch (options.kind) {
    case 'smtp':
      return createSmtpMailer(options.smtp, logger);
    case 'log':
      if (nodeEnv === 'production') {
        throw new Error(
          'The log mail transport is not allowed in production (it logs action links with tokens); set SMTP_HOST',
        );
      }
      return createLogMailer(logger);
    case 'disabled':
      return createDisabledMailer(logger);
  }
}

function createSmtpMailer(smtp: SmtpOptions, logger: Logger): Mailer {
  const transporter = createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.security === 'tls',
    requireTLS: smtp.security === 'starttls',
    ignoreTLS: smtp.security === 'none',
    auth: smtp.user !== undefined ? { user: smtp.user, pass: smtp.password ?? '' } : undefined,
    tls: {
      rejectUnauthorized: smtp.verifyCert,
      minVersion: SMTP_MIN_TLS_VERSION,
      // SNI must be a host name; Node warns (DEP0123) when it is given an IP address.
      ...(isIP(smtp.host) === 0 ? { servername: smtp.host } : {}),
    },
    connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
    greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
    socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  return {
    transport: 'smtp',
    async send(message: MailMessage): Promise<MailDelivery> {
      try {
        await transporter.sendMail({
          from: { name: smtp.fromName, address: smtp.from },
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
          headers: { 'Auto-Submitted': 'auto-generated' },
        });
      } catch (error) {
        throw MailDeliveryError.from(error);
      }
      logger.debug({ kind: message.kind, to: maskEmail(message.to) }, 'e-mail sent');
      return 'smtp';
    },
    async verifyConnection(): Promise<boolean> {
      try {
        await transporter.verify();
        return true;
      } catch (error) {
        logger.warn(
          { err: MailDeliveryError.from(error), host: smtp.host, port: smtp.port },
          'SMTP connection check failed',
        );
        return false;
      }
    },
    close() {
      transporter.close();
    },
  };
}

function createLogMailer(logger: Logger): Mailer {
  return {
    transport: 'log',
    send(message: MailMessage): Promise<MailDelivery> {
      // Development only (createMailer refuses this transport in production). The one place that
      // logs the action URL (verification or password reset link, any MailKind).
      logger.info(
        { kind: message.kind, to: maskEmail(message.to), url: message.actionUrl },
        'e-mail not sent (no SMTP_HOST): action link',
      );
      return Promise.resolve('logged');
    },
    verifyConnection: () => Promise.resolve(true),
    close() {},
  };
}

function createDisabledMailer(logger: Logger): Mailer {
  return {
    transport: 'disabled',
    send(message: MailMessage): Promise<MailDelivery> {
      logger.debug({ kind: message.kind }, 'e-mail dropped (mail transport disabled)');
      return Promise.resolve('skipped');
    },
    verifyConnection: () => Promise.resolve(true),
    close() {},
  };
}
