import { connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { mailSinkOptionsFromEnv, parseMail, startMailSink, type MailSink } from './sink';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
const LINK = `http://127.0.0.1:8080/verify-email#token=${TOKEN}`;

function crlf(lines: string[]): string {
  return lines.join('\r\n');
}

describe('parseMail', () => {
  it('decodes multipart/alternative with quoted-printable soft breaks and =3D', () => {
    // A long link split by QP soft line breaks, "=" encoded as =3D, UTF-8 bytes as =XX.
    const qpLink = `http://127.0.0.1:8080/verify-email#token=3D${TOKEN.slice(0, 20)}=\r\n${TOKEN.slice(20)}`;
    const raw = crlf([
      'From: RonnAge <noreply@ronnage.test>',
      'To: hrac@ronnage.test',
      'Subject: =?UTF-8?Q?Potvr=C4=8F_sv=C5=AFj_=C3=BA=C4=8Det?=',
      'MIME-Version: 1.0',
      'Content-Type: multipart/alternative;',
      ' boundary="--_b1"',
      '',
      '----_b1',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Potvr=C4=8F e-mail:',
      qpLink,
      '----_b1',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      `<a href=3D"${LINK.replace('=', '=3D')}">Potvrdit</a>`,
      '----_b1--',
      '',
    ]);
    const mail = parseMail(raw);
    expect(mail.subject).toBe('Potvrď svůj účet');
    expect(mail.contentType).toMatch(/^multipart\/alternative;/);
    expect(mail.text).toBe(`Potvrď e-mail:\r\n${LINK}`);
    expect(mail.html).toBe(`<a href="${LINK}">Potvrdit</a>`);
  });

  it('decodes base64 parts nested in multipart/mixed and a base64 subject', () => {
    const text = Buffer.from(`Ahoj, tady je odkaz:\n${LINK}\n`, 'utf8').toString('base64');
    const html = Buffer.from('<p>Žluťoučký kůň</p>', 'utf8').toString('base64');
    const subject = Buffer.from('Vítej v RonnAge', 'utf8').toString('base64');
    const raw = crlf([
      `Subject: =?utf-8?B?${subject}?=`,
      'Content-Type: multipart/mixed; boundary=outer',
      '',
      'preamble',
      '--outer',
      'Content-Type: multipart/alternative; boundary="inner"',
      '',
      '--inner',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      text.slice(0, 40),
      text.slice(40),
      '--inner',
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: BASE64',
      '',
      html,
      '--inner--',
      '--outer',
      'Content-Type: text/plain',
      'Content-Disposition: attachment; filename="x.txt"',
      '',
      'attachment',
      '--outer--',
    ]);
    const mail = parseMail(raw);
    expect(mail.subject).toBe('Vítej v RonnAge');
    expect(mail.text).toBe(`Ahoj, tady je odkaz:\n${LINK}\n`);
    expect(mail.html).toBe('<p>Žluťoučký kůň</p>');
  });

  it('joins adjacent encoded-words and folded subject lines', () => {
    const raw = crlf([
      'Subject: =?utf-8?Q?Potvr=C4=8F?=',
      '  =?utf-8?Q?_sv=C5=AFj_=C3=BA=C4=8Det?= v RonnAge',
      '',
      'body',
    ]);
    expect(parseMail(raw).subject).toBe('Potvrď svůj účet v RonnAge');
  });

  it('reads a single-part message (7bit, 8bit UTF-8 given as text)', () => {
    const mail = parseMail(crlf(['Subject: Ahoj', '', 'první řádek', 'druhý']));
    expect(mail).toEqual({
      subject: 'Ahoj',
      text: 'první řádek\r\ndruhý',
      html: '',
      contentType: 'text/plain',
    });
    const html = parseMail(crlf(['Content-Type: text/html; charset=utf-8', '', '<b>x</b>']));
    expect(html.html).toBe('<b>x</b>');
    expect(html.text).toBe('');
  });

  it('never throws on garbage', () => {
    expect(() => parseMail('')).not.toThrow();
    expect(parseMail('no headers at all').text).toBe('');
    expect(parseMail(crlf(['Content-Type: multipart/alternative', '', 'x'])).text).toBe('');
  });
});

describe('mailSinkOptionsFromEnv', () => {
  it('applies defaults and validates numbers', () => {
    expect(mailSinkOptionsFromEnv({})).toEqual({
      host: '0.0.0.0',
      smtpPort: 2525,
      httpPort: 8025,
      maxMessages: 500,
      maxMessageBytes: 1_048_576,
    });
    expect(mailSinkOptionsFromEnv({ MAIL_SINK_SMTP_PORT: '2626' }).smtpPort).toBe(2626);
    expect(() => mailSinkOptionsFromEnv({ MAIL_SINK_HTTP_PORT: 'abc' })).toThrow(
      /MAIL_SINK_HTTP_PORT/,
    );
  });
});

/** Line-oriented SMTP client for the tests: `expect(code)` waits for the next complete reply. */
class SmtpTestClient {
  private buffer = '';
  private readonly waiters: Array<() => void> = [];
  readonly socket: Socket;
  closed = false;

  constructor(port: number) {
    this.socket = connect(port, '127.0.0.1');
    this.socket.setEncoding('latin1');
    this.socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      this.waiters.splice(0).forEach((wake) => wake());
    });
    this.socket.on('close', () => {
      this.closed = true;
      this.waiters.splice(0).forEach((wake) => wake());
    });
  }

  /** Next full reply (multi-line `250-…` continues until `250 …`). */
  async reply(): Promise<string> {
    for (;;) {
      const match = /^((?:\d{3}-[^\r\n]*\r\n)*\d{3}(?: [^\r\n]*)?\r\n)/.exec(this.buffer);
      if (match?.[1]) {
        this.buffer = this.buffer.slice(match[1].length);
        return match[1].trimEnd();
      }
      if (this.closed) throw new Error(`connection closed, buffer: ${JSON.stringify(this.buffer)}`);
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
  }

  async send(line: string): Promise<string> {
    this.socket.write(`${line}\r\n`);
    return this.reply();
  }

  write(data: string): void {
    this.socket.write(data);
  }
}

let sink: MailSink | undefined;
const clients: SmtpTestClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.destroy();
  await sink?.close();
  sink = undefined;
});

async function start(maxMessageBytes = 64 * 1024, maxMessages = 10): Promise<MailSink> {
  sink = await startMailSink({
    host: '127.0.0.1',
    smtpPort: 0,
    httpPort: 0,
    maxMessages,
    maxMessageBytes,
    log: () => undefined,
  });
  return sink;
}

async function client(port: number): Promise<SmtpTestClient> {
  const c = new SmtpTestClient(port);
  clients.push(c);
  expect(await c.reply()).toBe('220 mailsink ESMTP');
  return c;
}

function message(to: string, subject: string, body: string[]): string {
  return crlf([
    'From: RonnAge <noreply@ronnage.test>',
    `To: ${to}`,
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    ...body,
  ]);
}

async function sendMail(c: SmtpTestClient, to: string[], data: string): Promise<string> {
  expect(await c.send('MAIL FROM:<noreply@ronnage.test> BODY=8BITMIME SIZE=100')).toBe('250 OK');
  for (const rcpt of to) expect(await c.send(`RCPT TO:<${rcpt}>`)).toBe('250 OK');
  expect(await c.send('DATA')).toMatch(/^354 /);
  c.write(`${data}\r\n.\r\n`);
  return c.reply();
}

describe('startMailSink (SMTP + HTTP)', () => {
  it('runs an SMTP conversation and serves the message over HTTP filtered by recipient', async () => {
    const s = await start();
    const c = await client(s.smtpPort);
    expect(await c.send('EHLO test.local')).toBe(
      ['250-mailsink', '250-8BITMIME', '250-SMTPUTF8', '250 SIZE 65536'].join('\r\n'),
    );
    expect(await c.send('STARTTLS')).toMatch(/^502 /);
    expect(await c.send('AUTH PLAIN AGFiYwBkZWY=')).toMatch(/^502 /);
    expect(await c.send('NOOP')).toBe('250 OK');
    expect(await c.send('FOO bar')).toMatch(/^500 /);

    // Dot-stuffed line (".hidden" is sent as "..hidden").
    const reply = await sendMail(
      c,
      ['Hrac@Ronnage.Test'],
      message('hrac@ronnage.test', 'Potvrzeni', ['Odkaz:', LINK, '..hidden']),
    );
    expect(reply).toBe('250 OK id=1');
    const second = await sendMail(c, ['jiny@ronnage.test'], message('x', 'Jiny', ['nic']));
    expect(second).toBe('250 OK id=2');
    expect(await c.send('QUIT')).toBe('221 Bye');

    expect(s.messages()).toHaveLength(2);
    const response = await fetch(
      `http://127.0.0.1:${s.httpPort}/messages?to=${encodeURIComponent('HRAC@ronnage.test')}`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = (await response.json()) as { messages: Array<Record<string, unknown>> };
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]).toMatchObject({
      id: 1,
      from: 'noreply@ronnage.test',
      to: ['hrac@ronnage.test'],
      subject: 'Potvrzeni',
      text: `Odkaz:\r\n${LINK}\r\n.hidden\r\n`,
      html: '',
      contentType: 'text/plain; charset=utf-8',
    });
    expect(typeof body.messages[0]?.receivedAt).toBe('string');

    const all = (await (await fetch(`http://127.0.0.1:${s.httpPort}/messages`)).json()) as {
      messages: Array<{ id: number }>;
    };
    expect(all.messages.map((m) => m.id)).toEqual([2, 1]);

    const health = await fetch(`http://127.0.0.1:${s.httpPort}/health`);
    expect(await health.json()).toEqual({ status: 'ok' });
    const missing = await fetch(`http://127.0.0.1:${s.httpPort}/nope`);
    expect(missing.status).toBe(404);

    const cleared = await fetch(`http://127.0.0.1:${s.httpPort}/messages`, { method: 'DELETE' });
    expect(cleared.status).toBe(204);
    expect(s.messages()).toHaveLength(0);
  });

  it('enforces the command sequence', async () => {
    const s = await start();
    const c = await client(s.smtpPort);
    expect(await c.send('MAIL FROM:<a@ronnage.test>')).toMatch(/^503 /);
    expect(await c.send('HELO test.local')).toBe('250 mailsink');
    expect(await c.send('RCPT TO:<b@ronnage.test>')).toMatch(/^503 /);
    expect(await c.send('DATA')).toMatch(/^503 /);
    expect(await c.send('MAIL FROM:<a@ronnage.test>')).toBe('250 OK');
    expect(await c.send('MAIL FROM:<a@ronnage.test>')).toMatch(/^503 /);
    expect(await c.send('DATA')).toMatch(/^503 /);
    expect(await c.send('RCPT TO:broken')).toMatch(/^501 /);
    expect(await c.send('RSET')).toBe('250 OK');
    expect(await c.send('RCPT TO:<b@ronnage.test>')).toMatch(/^503 /);
  });

  it('rejects an oversized message with 552 and keeps the connection usable', async () => {
    const s = await start(2048);
    const c = await client(s.smtpPort);
    expect(await c.send('EHLO test.local')).toMatch(/250 SIZE 2048$/);
    const big = message(
      'a@ronnage.test',
      'Velka',
      Array.from({ length: 200 }, () => 'x'.repeat(70)),
    );
    expect(await sendMail(c, ['a@ronnage.test'], big)).toMatch(/^552 /);
    expect(s.messages()).toHaveLength(0);
    const small = message('a@ronnage.test', 'Mala', ['ok']);
    expect(await sendMail(c, ['a@ronnage.test'], small)).toBe('250 OK id=1');
    expect(s.messages()[0]?.subject).toBe('Mala');
  });

  it('handles a DATA terminator split across TCP chunks and keeps only maxMessages', async () => {
    const s = await start(64 * 1024, 2);
    const c = await client(s.smtpPort);
    await c.send('EHLO test.local');
    for (let i = 1; i <= 3; i++) {
      expect(await c.send('MAIL FROM:<a@ronnage.test>')).toBe('250 OK');
      expect(await c.send('RCPT TO:<a@ronnage.test>')).toBe('250 OK');
      expect(await c.send('DATA')).toMatch(/^354 /);
      c.write(`${message('a@ronnage.test', `Zprava ${i}`, ['telo'])}\r\n`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      c.write('.');
      await new Promise((resolve) => setTimeout(resolve, 10));
      c.write('\r\n');
      expect(await c.reply()).toBe(`250 OK id=${i}`);
    }
    expect(s.messages().map((m) => m.subject)).toEqual(['Zprava 2', 'Zprava 3']);
  });

  it('closes idle connections', async () => {
    sink = await startMailSink({
      host: '127.0.0.1',
      smtpPort: 0,
      httpPort: 0,
      maxMessages: 10,
      maxMessageBytes: 4096,
      idleTimeoutMs: 50,
      log: () => undefined,
    });
    const c = await client(sink.smtpPort);
    expect(await c.reply()).toMatch(/^421 /);
  });

  it('escapes message fields in the HTML index', async () => {
    const s = await start();
    const c = await client(s.smtpPort);
    await c.send('EHLO test.local');
    await sendMail(c, ['a@ronnage.test'], message('a', '<script>alert(1)</script>', ['<b>']));
    const page = await (await fetch(`http://127.0.0.1:${s.httpPort}/`)).text();
    expect(page).not.toContain('<script>');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).toContain('&lt;b&gt;');
  });
});
