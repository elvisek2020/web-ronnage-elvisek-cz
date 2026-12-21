import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { pino, type Logger } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { createMailer, mailerOptionsFromConfig, type MailMessage } from '../src/mail';
import { MailDeliveryError, maskEmail } from '../src/mail/mailer';
import type { SmtpOptions } from '../src/mail/types';

// --- helpers --------------------------------------------------------------------------------

/** Generated for tests only; asserted never to appear in logs or errors. */
const TOKEN = 'TestOnlyToken_abcdefghijklmnopqrstuvwxyz0-9';
const LINK = `https://hra.example.test/verify-email#token=${TOKEN}`;
const SMTP_TEST_PASSWORD = 'test-only-smtp-password-9f3a';

interface LogLine {
  readonly level: number;
  readonly msg?: string;
  readonly [key: string]: unknown;
}

function captureLogger(): { logger: Logger; lines: LogLine[] } {
  const lines: LogLine[] = [];
  const logger = pino(
    { level: 'trace' },
    {
      write(chunk: string) {
        lines.push(JSON.parse(chunk) as LogLine);
      },
    },
  );
  return { logger, lines };
}

/** pino levels: 40 = warn, 50 = error, 60 = fatal. */
const WARN = 40;

function message(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    kind: 'verify_email',
    to: 'hrac@example.test',
    subject: 'Potvrď svůj účet v RonnAge',
    text: `Vítej v RonnAge\n\nOdkaz:\n${LINK}\n\nTým RonnAge\n`,
    html: `<!DOCTYPE html><html lang="cs"><body><a href="${LINK}">Potvrdit e-mail</a> ${LINK}</body></html>`,
    actionUrl: LINK,
    ...overrides,
  };
}

interface FakeSmtpOptions {
  /** Advertise AUTH PLAIN in the EHLO reply. */
  readonly auth?: boolean;
  /** Reject AUTH with 535 (the reply echoes the credentials to prove they never leak). */
  readonly rejectAuth?: boolean;
}

interface FakeSmtpSession {
  ehlo: boolean;
  auth: string[];
  mailFrom?: string;
  rcptTo: string[];
  data?: string;
}

interface FakeSmtp {
  readonly port: number;
  readonly sessions: FakeSmtpSession[];
  close(): Promise<void>;
}

/** Minimal SMTP server on 127.0.0.1:0 (no TLS): enough for nodemailer's happy and error paths. */
async function startFakeSmtp(options: FakeSmtpOptions = {}): Promise<FakeSmtp> {
  const sessions: FakeSmtpSession[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    const session: FakeSmtpSession = { ehlo: false, auth: [], rcptTo: [] };
    sessions.push(session);
    let buffer = '';
    let mode: 'command' | 'data' | 'auth' = 'command';
    const reply = (line: string) => socket.write(`${line}\r\n`);
    const handleAuth = (payload: string) => {
      const decoded = Buffer.from(payload, 'base64').toString('utf8');
      session.auth.push(decoded);
      if (options.rejectAuth) reply(`535 5.7.8 Authentication failed for ${decoded}`);
      else reply('235 2.7.0 Authentication successful');
    };
    reply('220 fake.test ESMTP');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (mode === 'data') {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          session.data = buffer
            .slice(0, end)
            .split('\r\n')
            .map((line) => (line.startsWith('..') ? line.slice(1) : line))
            .join('\r\n');
          buffer = buffer.slice(end + 5);
          mode = 'command';
          reply('250 2.0.0 queued');
          continue;
        }
        const newline = buffer.indexOf('\r\n');
        if (newline < 0) return;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        if (mode === 'auth') {
          mode = 'command';
          handleAuth(line);
          continue;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) {
          session.ehlo = true;
          reply('250-fake.test');
          if (options.auth) reply('250-AUTH PLAIN');
          reply('250 8BITMIME');
        } else if (upper.startsWith('HELO')) {
          reply('250 fake.test');
        } else if (upper.startsWith('AUTH PLAIN')) {
          const initial = line.slice('AUTH PLAIN'.length).trim();
          if (initial) handleAuth(initial);
          else {
            mode = 'auth';
            reply('334 ');
          }
        } else if (upper.startsWith('MAIL FROM:')) {
          session.mailFrom = line.slice('MAIL FROM:'.length).trim();
          reply('250 2.1.0 ok');
        } else if (upper.startsWith('RCPT TO:')) {
          session.rcptTo.push(line.slice('RCPT TO:'.length).trim());
          reply('250 2.1.5 ok');
        } else if (upper === 'DATA') {
          mode = 'data';
          reply('354 go ahead');
        } else if (upper === 'QUIT') {
          reply('221 bye');
          socket.end();
        } else if (upper === 'RSET' || upper === 'NOOP') {
          reply('250 ok');
        } else {
          reply('502 5.5.2 not implemented');
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    sessions,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** A port that nothing listens on (bound then released). */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function smtpOptions(port: number, overrides: Partial<SmtpOptions> = {}): SmtpOptions {
  return {
    host: '127.0.0.1',
    port,
    security: 'none',
    from: 'noreply@ronnage.test',
    fromName: 'RonnAge Test',
    verifyCert: true,
    ...overrides,
  };
}

interface MimePart {
  readonly headers: string;
  readonly body: string;
}

function decodeQuotedPrintable(body: string): string {
  const bytes: number[] = [];
  const soft = body.replace(/=\r\n/g, '');
  for (let i = 0; i < soft.length; i += 1) {
    const char = soft[i]!;
    const hex = soft.slice(i + 1, i + 3);
    if (char === '=' && /^[0-9A-F]{2}$/i.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(char, 'utf8'));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Splits a multipart message (as received over SMTP) into its decoded parts. */
function parseMultipart(raw: string): { headers: string; parts: MimePart[] } {
  const split = raw.indexOf('\r\n\r\n');
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
  const boundary = /boundary="?([^";\r\n]+)"?/i.exec(headers)?.[1];
  if (!boundary) throw new Error('no multipart boundary');
  const parts = raw
    .slice(split + 4)
    .split(`--${boundary}`)
    .slice(1, -1)
    .map((chunk) => {
      const trimmed = chunk.replace(/^\r\n/, '');
      const at = trimmed.indexOf('\r\n\r\n');
      const partHeaders = trimmed.slice(0, at).replace(/\r\n[ \t]+/g, ' ');
      const encoded = trimmed.slice(at + 4).replace(/\r\n$/, '');
      const encoding = /content-transfer-encoding:\s*([\w-]+)/i.exec(partHeaders)?.[1];
      const body =
        encoding?.toLowerCase() === 'base64'
          ? Buffer.from(encoded.replace(/\s+/g, ''), 'base64').toString('utf8')
          : encoding?.toLowerCase() === 'quoted-printable'
            ? decodeQuotedPrintable(encoded)
            : encoded;
      return { headers: partHeaders, body };
    });
  return { headers, parts };
}

const servers: FakeSmtp[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function fakeSmtp(options?: FakeSmtpOptions): Promise<FakeSmtp> {
  const server = await startFakeSmtp(options);
  servers.push(server);
  return server;
}

// --- tests ----------------------------------------------------------------------------------

describe('maskEmail', () => {
  it('keeps only the first character of the local part', () => {
    expect(maskEmail('hrac@example.test')).toBe('h***@example.test');
    expect(maskEmail('a@b.test')).toBe('a***@b.test');
    expect(maskEmail('no-at-sign')).toBe('***');
  });
});

describe('MailDeliveryError', () => {
  it('keeps only a safe code and the SMTP status, nothing else', () => {
    const source = Object.assign(new Error(`535 auth failed for user:${SMTP_TEST_PASSWORD}`), {
      code: 'EAUTH',
      responseCode: 535,
      response: `535 auth failed ${SMTP_TEST_PASSWORD}`,
      command: 'AUTH PLAIN',
    });
    const error = MailDeliveryError.from(source);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect(error.message).toBe('SMTP delivery failed (EAUTH, 535)');
    expect(error.code).toBe('EAUTH');
    expect(error.responseCode).toBe(535);
    expect(error.cause).toBeUndefined();
    const serialized = `${JSON.stringify(error)} ${String(error.stack)} ${JSON.stringify(Object.entries(error))}`;
    expect(serialized).not.toContain(SMTP_TEST_PASSWORD);
    expect(serialized).not.toContain('AUTH PLAIN');
  });

  it('drops codes and statuses that are not well-formed', () => {
    const error = MailDeliveryError.from({ code: 'pass=secret value', responseCode: 9999 });
    expect(error.code).toBeUndefined();
    expect(error.responseCode).toBeUndefined();
    expect(error.message).toBe('SMTP delivery failed');
    expect(MailDeliveryError.from('boom').message).toBe('SMTP delivery failed');
  });
});

describe('mailerOptionsFromConfig', () => {
  it('SMTP_HOST set → smtp with the resolved settings', () => {
    const config = loadConfig({
      SMTP_HOST: 'smtp.example.test',
      SMTP_FROM: 'noreply@example.test',
      SMTP_SECURITY: 'tls',
      SMTP_USER: 'relay-user',
      SMTP_PASSWORD: SMTP_TEST_PASSWORD,
      SMTP_VERIFY_CERT: 'false',
    });
    expect(mailerOptionsFromConfig(config)).toEqual({
      kind: 'smtp',
      smtp: {
        host: 'smtp.example.test',
        port: 465,
        security: 'tls',
        user: 'relay-user',
        password: SMTP_TEST_PASSWORD,
        from: 'noreply@example.test',
        fromName: 'RonnAge',
        verifyCert: false,
      },
    });
  });

  it('no SMTP user → no credentials at all', () => {
    const config = loadConfig({ SMTP_HOST: 'mailsink', SMTP_FROM: 'noreply@ronnage.test' });
    const options = mailerOptionsFromConfig(config);
    expect(options.kind).toBe('smtp');
    if (options.kind !== 'smtp') return;
    expect(options.smtp).not.toHaveProperty('user');
    expect(options.smtp).not.toHaveProperty('password');
    expect(options.smtp.port).toBe(587);
  });

  it('no SMTP_HOST → log outside production, disabled in production', () => {
    expect(mailerOptionsFromConfig(loadConfig({}))).toEqual({ kind: 'log' });
    expect(mailerOptionsFromConfig(loadConfig({ NODE_ENV: 'test' }))).toEqual({ kind: 'log' });
    const production = loadConfig({
      NODE_ENV: 'production',
      JWT_SECRET: 'test-only-jwt-secret-0123456789abcdef',
      EMAIL_VERIFICATION_REQUIRED: 'false',
    });
    expect(mailerOptionsFromConfig(production)).toEqual({ kind: 'disabled' });
  });
});

describe('createMailer: log transport (development)', () => {
  it('logs the action URL at info, once, with a masked recipient', async () => {
    const { logger, lines } = captureLogger();
    const mailer = createMailer({ kind: 'log' }, logger, 'development');
    expect(mailer.transport).toBe('log');
    await expect(mailer.send(message())).resolves.toBe('logged');
    const withToken = lines.filter((line) => JSON.stringify(line).includes(TOKEN));
    expect(withToken).toHaveLength(1);
    expect(withToken[0]).toMatchObject({
      level: 30,
      kind: 'verify_email',
      to: 'h***@example.test',
      url: LINK,
    });
    expect(JSON.stringify(lines)).not.toContain('hrac@example.test');
    expect(lines.filter((line) => line.level >= WARN)).toEqual([]);
    await expect(mailer.verifyConnection()).resolves.toBe(true);
    mailer.close();
  });

  it('refuses to exist in production', () => {
    const { logger } = captureLogger();
    expect(() => createMailer({ kind: 'log' }, logger, 'production')).toThrow(/production/);
  });
});

describe('createMailer: disabled transport', () => {
  it('skips the message without logging the link', async () => {
    const { logger, lines } = captureLogger();
    const mailer = createMailer({ kind: 'disabled' }, logger, 'production');
    expect(mailer.transport).toBe('disabled');
    await expect(mailer.send(message())).resolves.toBe('skipped');
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
    await expect(mailer.verifyConnection()).resolves.toBe(true);
  });
});

describe('createMailer: SMTP transport (fake server, security none)', () => {
  it('delivers multipart/alternative with text and HTML, From name and Auto-Submitted', async () => {
    const smtp = await fakeSmtp();
    const { logger, lines } = captureLogger();
    const mailer = createMailer(
      { kind: 'smtp', smtp: smtpOptions(smtp.port) },
      logger,
      'production',
    );
    expect(mailer.transport).toBe('smtp');
    await expect(mailer.send(message())).resolves.toBe('smtp');
    mailer.close();

    const session = smtp.sessions.find((candidate) => candidate.data !== undefined);
    expect(session).toBeDefined();
    expect(session!.auth).toEqual([]);
    expect(session!.mailFrom).toContain('<noreply@ronnage.test>');
    expect(session!.rcptTo).toEqual(['<hrac@example.test>']);

    const { headers, parts } = parseMultipart(session!.data!);
    expect(headers).toMatch(/^Content-Type: multipart\/alternative;/im);
    expect(headers).toMatch(/^From: "?RonnAge Test"? <noreply@ronnage\.test>/im);
    expect(headers).toMatch(/^To: hrac@example\.test/im);
    expect(headers).toMatch(/^Auto-Submitted: auto-generated/im);
    expect(headers).toMatch(/^Subject: =\?UTF-8\?/im);
    expect(parts).toHaveLength(2);
    const [text, html] = parts;
    expect(text!.headers).toMatch(/content-type: text\/plain; charset=utf-8/i);
    expect(html!.headers).toMatch(/content-type: text\/html; charset=utf-8/i);
    expect(text!.body).toContain(LINK);
    expect(text!.body).toContain('Vítej v RonnAge');
    expect(html!.body).toContain(`href="${LINK}"`);

    // Nothing the SMTP transport logs contains the token (at any level).
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
    expect(JSON.stringify(lines)).not.toContain('hrac@example.test');
  });

  it('authenticates only when a user is configured', async () => {
    const smtp = await fakeSmtp({ auth: true });
    const { logger } = captureLogger();
    const anonymous = createMailer(
      { kind: 'smtp', smtp: smtpOptions(smtp.port) },
      logger,
      'production',
    );
    await anonymous.send(message());
    anonymous.close();
    expect(smtp.sessions.flatMap((session) => session.auth)).toEqual([]);

    const withUser = createMailer(
      {
        kind: 'smtp',
        smtp: smtpOptions(smtp.port, { user: 'relay-user', password: SMTP_TEST_PASSWORD }),
      },
      logger,
      'production',
    );
    await withUser.send(message());
    withUser.close();
    expect(smtp.sessions.flatMap((session) => session.auth)).toEqual([
      `\u0000relay-user\u0000${SMTP_TEST_PASSWORD}`,
    ]);
  });

  it('rejected AUTH → sanitized MailDeliveryError without password or server text', async () => {
    const smtp = await fakeSmtp({ auth: true, rejectAuth: true });
    const { logger, lines } = captureLogger();
    const mailer = createMailer(
      {
        kind: 'smtp',
        smtp: smtpOptions(smtp.port, { user: 'relay-user', password: SMTP_TEST_PASSWORD }),
      },
      logger,
      'production',
    );
    const error: unknown = await mailer.send(message()).then(
      () => null,
      (reason: unknown) => reason,
    );
    mailer.close();
    expect(error).toBeInstanceOf(MailDeliveryError);
    const delivery = error as MailDeliveryError;
    expect(delivery.code).toBe('EAUTH');
    expect(delivery.responseCode).toBe(535);
    expect(delivery.message).toBe('SMTP delivery failed (EAUTH, 535)');
    expect(delivery.cause).toBeUndefined();
    const serialized = `${delivery.message} ${JSON.stringify(delivery)} ${String(delivery.stack)}`;
    expect(serialized).not.toContain(SMTP_TEST_PASSWORD);
    expect(serialized).not.toContain('Authentication failed');
    expect(serialized).not.toContain(TOKEN);
    expect(smtp.sessions.some((session) => session.data !== undefined)).toBe(false);
    expect(JSON.stringify(lines)).not.toContain(SMTP_TEST_PASSWORD);
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
  });

  it('starttls requires TLS: a server without STARTTLS gets no message', async () => {
    const smtp = await fakeSmtp();
    const { logger } = captureLogger();
    const mailer = createMailer(
      { kind: 'smtp', smtp: smtpOptions(smtp.port, { security: 'starttls' }) },
      logger,
      'production',
    );
    await expect(mailer.send(message())).rejects.toBeInstanceOf(MailDeliveryError);
    mailer.close();
    expect(smtp.sessions.some((session) => session.data !== undefined)).toBe(false);
  });

  it('unreachable server → MailDeliveryError; verifyConnection false with a sanitized warn', async () => {
    const port = await closedPort();
    const { logger, lines } = captureLogger();
    const mailer = createMailer(
      {
        kind: 'smtp',
        smtp: smtpOptions(port, { user: 'relay-user', password: SMTP_TEST_PASSWORD }),
      },
      logger,
      'production',
    );
    const error: unknown = await mailer.send(message()).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as MailDeliveryError).code).toMatch(/^E[A-Z]+$/);

    await expect(mailer.verifyConnection()).resolves.toBe(false);
    mailer.close();
    const warnings = lines.filter((line) => line.level >= WARN);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ msg: 'SMTP connection check failed' });
    expect((warnings[0]!.err as { type?: string }).type).toBe('MailDeliveryError');
    expect(JSON.stringify(lines)).not.toContain(SMTP_TEST_PASSWORD);
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
  });

  it('verifyConnection succeeds against a reachable server', async () => {
    const smtp = await fakeSmtp();
    const { logger, lines } = captureLogger();
    const mailer = createMailer(
      { kind: 'smtp', smtp: smtpOptions(smtp.port) },
      logger,
      'production',
    );
    await expect(mailer.verifyConnection()).resolves.toBe(true);
    mailer.close();
    expect(lines.filter((line) => line.level >= WARN)).toEqual([]);
  });
});
