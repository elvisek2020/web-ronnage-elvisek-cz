/**
 * Development-only SMTP sink (M4.1, ADR 0011 §9, docs/milestones/M4.1.md §10.1): accepts every
 * e-mail on an SMTP port (no TLS, no AUTH), keeps the newest messages in memory and serves them as
 * JSON on an HTTP port, so E2E runs and the load-test bots can read verification links. Runs in
 * the `mailsink` service of docker-compose.override.yml (node:26-alpine, this file bind-mounted
 * and executed with Node's type stripping) and is never part of production.
 *
 * Self-contained on purpose: only `node:` imports, no relative imports, erasable TypeScript only.
 * Logs one line per received message (id, recipient count, subject), never a body.
 *
 * Env (when run as the entrypoint): MAIL_SINK_HOST (default 0.0.0.0), MAIL_SINK_SMTP_PORT (2525),
 * MAIL_SINK_HTTP_PORT (8025), MAIL_SINK_MAX_MESSAGES (500), MAIL_SINK_MAX_MESSAGE_BYTES (1048576).
 *
 * HTTP API: `GET /health` → 200 `{status:'ok'}`; `GET /messages?to=<address>` → 200
 * `{messages: SinkMessage[]}` newest first (recipient match is case-insensitive; without `to`
 * all messages); `DELETE /messages` → 204; `GET /` → minimal HTML list (escaped).
 */
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import {
  createServer as createNetServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';

/** One received e-mail as served by `GET /messages`. */
export interface SinkMessage {
  /** Increasing id (1, 2, …) per sink process. */
  readonly id: number;
  /** ISO timestamp when DATA completed. */
  readonly receivedAt: string;
  /** Envelope sender (MAIL FROM). */
  readonly from: string;
  /** Envelope recipients (RCPT TO), lower-cased. */
  readonly to: readonly string[];
  /** Decoded Subject header (RFC 2047 encoded-words decoded). */
  readonly subject: string;
  /** Decoded text/plain part ('' when absent). */
  readonly text: string;
  /** Decoded text/html part ('' when absent). */
  readonly html: string;
  /** Top-level Content-Type header value (e.g. `multipart/alternative; boundary=…`). */
  readonly contentType: string;
}

/** Parsed content of one raw RFC 5322 message (headers + MIME body). */
export interface ParsedMail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly contentType: string;
}

// --- MIME parsing ---------------------------------------------------------------------------

/** Nested multiparts deeper than this are ignored (defensive; real mails use 1-3 levels). */
const MAX_MIME_DEPTH = 8;

interface MimeEntity {
  /** Lower-cased header name → first value, unfolded, still in byte form (latin1 string). */
  readonly headers: Map<string, string>;
  readonly body: Buffer;
}

interface ContentType {
  readonly type: string;
  readonly params: Map<string, string>;
}

function splitEntity(raw: Buffer): MimeEntity {
  const text = raw.toString('latin1');
  let end = text.indexOf('\r\n\r\n');
  let separator = 4;
  const lf = text.indexOf('\n\n');
  if (end < 0 || (lf >= 0 && lf < end)) {
    end = lf;
    separator = 2;
  }
  const headerText = end < 0 ? text : text.slice(0, end);
  const body = end < 0 ? Buffer.alloc(0) : raw.subarray(end + separator);
  const headers = new Map<string, string>();
  const lines: string[] = [];
  for (const line of headerText.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && lines.length > 0) {
      lines[lines.length - 1] += ` ${line.trim()}`;
    } else if (line !== '') {
      lines.push(line);
    }
  }
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { headers, body };
}

function parseContentType(value: string | undefined): ContentType {
  const params = new Map<string, string>();
  if (value === undefined || value.trim() === '') return { type: 'text/plain', params };
  const [type = '', ...rest] = value.split(';');
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    let paramValue = part.slice(eq + 1).trim();
    if (paramValue.startsWith('"') && paramValue.endsWith('"') && paramValue.length >= 2) {
      paramValue = paramValue.slice(1, -1);
    }
    params.set(part.slice(0, eq).trim().toLowerCase(), paramValue);
  }
  return { type: type.trim().toLowerCase() || 'text/plain', params };
}

function decodeCharset(bytes: Buffer, charset: string | undefined): string {
  const label = (charset ?? 'utf-8').trim().toLowerCase() || 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function decodeQuotedPrintable(input: string): Buffer {
  const soft = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < soft.length; i++) {
    const char = soft.charCodeAt(i);
    if (char === 0x3d && /^[0-9A-Fa-f]{2}$/.test(soft.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(soft.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(char & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function decodeTransfer(body: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'base64':
      return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
    case 'quoted-printable':
      return decodeQuotedPrintable(body.toString('latin1'));
    default:
      return body;
  }
}

/** Decodes RFC 2047 encoded-words; other bytes of the value are read as UTF-8 (SMTPUTF8). */
function decodeHeader(value: string): string {
  const utf8 = decodeCharset(Buffer.from(value, 'latin1'), 'utf-8');
  return utf8
    .replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)/g, '$1')
    .replace(
      /=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g,
      (_match, charset: string, kind: string, data: string) => {
        const bytes =
          kind.toUpperCase() === 'B'
            ? Buffer.from(data, 'base64')
            : decodeQuotedPrintable(data.replace(/_/g, ' '));
        // RFC 2231 language suffix: utf-8*cs
        return decodeCharset(bytes, charset.split('*')[0]);
      },
    );
}

function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const text = body.toString('latin1');
  const delimiter = `--${boundary}`;
  const parts: Buffer[] = [];
  let position = text.indexOf(delimiter);
  while (position >= 0) {
    let start = position + delimiter.length;
    if (text.startsWith('--', start)) break; // close delimiter
    const lineEnd = text.indexOf('\n', start);
    if (lineEnd < 0) break;
    start = lineEnd + 1;
    const next = text.indexOf(delimiter, start);
    if (next < 0) break;
    // The CRLF before the next delimiter belongs to the delimiter.
    let end = next;
    if (text[end - 1] === '\n') end--;
    if (text[end - 1] === '\r') end--;
    parts.push(body.subarray(start, Math.max(start, end)));
    position = next;
  }
  return parts;
}

interface Collected {
  text: string | null;
  html: string | null;
}

function collect(entity: MimeEntity, out: Collected, depth: number): void {
  const contentType = parseContentType(entity.headers.get('content-type'));
  if (contentType.type.startsWith('multipart/')) {
    const boundary = contentType.params.get('boundary');
    if (boundary === undefined || boundary === '' || depth >= MAX_MIME_DEPTH) return;
    for (const part of splitMultipart(entity.body, boundary)) {
      collect(splitEntity(part), out, depth + 1);
    }
    return;
  }
  const disposition = (entity.headers.get('content-disposition') ?? '').toLowerCase();
  if (disposition.startsWith('attachment')) return;
  if (contentType.type !== 'text/plain' && contentType.type !== 'text/html') return;
  const decoded = decodeCharset(
    decodeTransfer(entity.body, entity.headers.get('content-transfer-encoding')),
    contentType.params.get('charset'),
  );
  if (contentType.type === 'text/plain' && out.text === null) out.text = decoded;
  if (contentType.type === 'text/html' && out.html === null) out.html = decoded;
}

function parseMailBytes(raw: Buffer): ParsedMail {
  const entity = splitEntity(raw);
  const out: Collected = { text: null, html: null };
  collect(entity, out, 0);
  return {
    subject: decodeHeader(entity.headers.get('subject') ?? ''),
    text: out.text ?? '',
    html: out.html ?? '',
    contentType: decodeHeader(entity.headers.get('content-type') ?? 'text/plain'),
  };
}

/**
 * Parses a raw message (CRLF line endings, dot-unstuffed): headers (unfolded), Subject
 * (RFC 2047 `=?utf-8?B?…?=` / `?Q?`), single-part or multipart (nested multipart/alternative and
 * multipart/mixed), part encodings base64 / quoted-printable / 7bit / 8bit, UTF-8 charset.
 * A string holding only code points ≤ 0xFF is read as raw bytes (latin1); otherwise as UTF-8 text.
 * Never throws: an unparsable message yields empty fields.
 */
export function parseMail(raw: string): ParsedMail {
  // eslint-disable-next-line no-control-regex
  const bytes = /[^\u0000-\u00ff]/.test(raw)
    ? Buffer.from(raw, 'utf8')
    : Buffer.from(raw, 'latin1');
  try {
    return parseMailBytes(bytes);
  } catch {
    return { subject: '', text: '', html: '', contentType: '' };
  }
}

// --- SMTP -------------------------------------------------------------------------------------

export interface MailSinkOptions {
  readonly host: string;
  readonly smtpPort: number;
  readonly httpPort: number;
  readonly maxMessages: number;
  readonly maxMessageBytes: number;
  /** One line per received message (default: stdout). Tests pass a no-op. */
  readonly log?: (line: string) => void;
  /** Idle SMTP connections are closed after this many ms (default 60 000). */
  readonly idleTimeoutMs?: number;
}

export interface MailSink {
  /** Bound ports (useful with port 0 in tests). */
  readonly smtpPort: number;
  readonly httpPort: number;
  messages(): readonly SinkMessage[];
  close(): Promise<void>;
}

const HOSTNAME = 'mailsink';
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;
/** A command line longer than this (without CRLF) closes the connection. */
const MAX_COMMAND_LINE_BYTES = 4096;
const CRLF = Buffer.from('\r\n', 'latin1');
const DATA_END = Buffer.from('\r\n.\r\n', 'latin1');

interface Transaction {
  from: string | null;
  to: string[];
}

function parsePath(argument: string, keyword: 'FROM' | 'TO'): string | null {
  const match = new RegExp(`^${keyword}:\\s*<([^>]*)>`, 'i').exec(argument.trim());
  return match ? (match[1] ?? '') : null;
}

function dotUnstuff(data: string): string {
  return data
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? line.slice(1) : line))
    .join('\r\n');
}

class SmtpSession {
  private pending: Buffer = Buffer.alloc(0);
  private greeted = false;
  private tx: Transaction = { from: null, to: [] };
  /** Non-null while receiving DATA; starts with a virtual CRLF so `\r\n.\r\n` also ends an empty body. */
  private data: Buffer | null = null;
  private dataBytes = 0;
  private tooBig = false;
  private closed = false;
  // Plain fields instead of parameter properties: the file must stay erasable TypeScript.
  private readonly socket: Socket;
  private readonly maxBytes: number;
  private readonly deliver: (tx: Transaction, raw: Buffer) => number;

  constructor(socket: Socket, maxBytes: number, deliver: (tx: Transaction, raw: Buffer) => number) {
    this.socket = socket;
    this.maxBytes = maxBytes;
    this.deliver = deliver;
    socket.on('data', (chunk: Buffer) => this.onData(chunk));
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      this.closed = true;
    });
    this.reply('220 mailsink ESMTP');
  }

  private reply(line: string): void {
    if (!this.closed && !this.socket.destroyed) this.socket.write(`${line}\r\n`);
  }

  private onData(chunk: Buffer): void {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    this.process();
  }

  private process(): void {
    while (!this.closed && this.pending.length > 0) {
      if (this.data !== null) {
        if (!this.consumeData()) return;
        continue;
      }
      const newline = this.pending.indexOf(0x0a);
      if (newline < 0) {
        if (this.pending.length > MAX_COMMAND_LINE_BYTES) {
          this.reply('500 5.5.2 line too long');
          this.socket.end();
          this.closed = true;
        }
        return;
      }
      const line = this.pending.subarray(0, newline).toString('latin1').replace(/\r$/, '');
      this.pending = this.pending.subarray(newline + 1);
      this.command(line);
    }
  }

  /** Returns false when more bytes are needed. */
  private consumeData(): boolean {
    const searchFrom = Math.max(0, (this.data?.length ?? 0) - (DATA_END.length - 1));
    this.data = Buffer.concat([this.data ?? CRLF, this.pending]);
    this.dataBytes += this.pending.length;
    this.pending = Buffer.alloc(0);
    const end = this.data.indexOf(DATA_END, searchFrom);
    if (end < 0) {
      if (this.dataBytes > this.maxBytes + DATA_END.length) {
        this.tooBig = true;
        // Keep just enough bytes to detect a terminator split across chunks.
        this.data = this.data.subarray(this.data.length - (DATA_END.length - 1));
      }
      return false;
    }
    const rest = this.data.subarray(end + DATA_END.length);
    // Body = bytes after the virtual CRLF up to and including the CRLF of the last line.
    const body = this.data.subarray(CRLF.length, end + CRLF.length);
    const tooBig = this.tooBig || body.length > this.maxBytes;
    this.data = null;
    this.dataBytes = 0;
    this.tooBig = false;
    this.pending = Buffer.from(rest);
    const tx = this.tx;
    this.tx = { from: null, to: [] };
    if (tooBig) {
      this.reply(`552 5.3.4 message exceeds the size limit of ${this.maxBytes} bytes`);
    } else {
      const unstuffed = Buffer.from(dotUnstuff(body.toString('latin1')), 'latin1');
      const id = this.deliver(tx, unstuffed);
      this.reply(`250 OK id=${id}`);
    }
    return true;
  }

  private command(line: string): void {
    const space = line.indexOf(' ');
    const verb = (space < 0 ? line : line.slice(0, space)).toUpperCase();
    const argument = space < 0 ? '' : line.slice(space + 1);
    switch (verb) {
      case 'EHLO':
        if (argument.trim() === '') return this.reply('501 5.5.4 EHLO needs a domain');
        this.greeted = true;
        this.tx = { from: null, to: [] };
        this.reply(`250-${HOSTNAME}`);
        this.reply('250-8BITMIME');
        this.reply('250-SMTPUTF8');
        return this.reply(`250 SIZE ${this.maxBytes}`);
      case 'HELO':
        if (argument.trim() === '') return this.reply('501 5.5.4 HELO needs a domain');
        this.greeted = true;
        this.tx = { from: null, to: [] };
        return this.reply(`250 ${HOSTNAME}`);
      case 'MAIL': {
        if (!this.greeted || this.tx.from !== null) return this.reply('503 5.5.1 bad sequence');
        const from = parsePath(argument, 'FROM');
        if (from === null) return this.reply('501 5.5.4 syntax: MAIL FROM:<address>');
        this.tx.from = from;
        return this.reply('250 OK');
      }
      case 'RCPT': {
        if (this.tx.from === null) return this.reply('503 5.5.1 bad sequence');
        const to = parsePath(argument, 'TO');
        if (to === null || to === '') return this.reply('501 5.5.4 syntax: RCPT TO:<address>');
        this.tx.to.push(to.toLowerCase());
        return this.reply('250 OK');
      }
      case 'DATA':
        if (this.tx.from === null || this.tx.to.length === 0) {
          return this.reply('503 5.5.1 bad sequence');
        }
        this.data = CRLF;
        this.dataBytes = 0;
        this.tooBig = false;
        return this.reply('354 End data with <CR><LF>.<CR><LF>');
      case 'RSET':
        this.tx = { from: null, to: [] };
        return this.reply('250 OK');
      case 'NOOP':
        return this.reply('250 OK');
      case 'QUIT':
        this.reply('221 Bye');
        this.closed = true;
        this.socket.end();
        return;
      case 'STARTTLS':
      case 'AUTH':
        return this.reply('502 5.5.1 not supported by the dev mail sink');
      default:
        return this.reply('500 5.5.2 unknown command');
    }
  }
}

// --- HTTP -------------------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
}

function renderIndex(messages: readonly SinkMessage[]): string {
  const rows = messages
    .map(
      (m) =>
        `<tr><td>${m.id}</td><td>${escapeHtml(m.receivedAt)}</td><td>${escapeHtml(m.to.join(', '))}</td>` +
        `<td>${escapeHtml(m.subject)}</td></tr><tr><td></td><td colspan="3"><pre>${escapeHtml(m.text)}</pre></td></tr>`,
    )
    .join('');
  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>RonnAge mail sink</title>' +
    '<style>body{font-family:system-ui,sans-serif;margin:1rem}td{vertical-align:top;padding:2px 8px}pre{white-space:pre-wrap;margin:0}</style>' +
    `</head><body><h1>RonnAge mail sink (dev only)</h1><p>${messages.length} message(s), newest first. JSON: <code>/messages?to=&lt;address&gt;</code></p>` +
    `<table><tr><th>id</th><th>received</th><th>to</th><th>subject</th></tr>${rows}</table></body></html>`
  );
}

function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  store: { list(): readonly SinkMessage[]; clear(): void },
): void {
  const url = new URL(req.url ?? '/', 'http://mailsink');
  const method = req.method ?? 'GET';
  if (url.pathname === '/health') {
    if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { error: 'method' });
    return sendJson(res, 200, { status: 'ok' });
  }
  if (url.pathname === '/messages') {
    if (method === 'DELETE') {
      store.clear();
      res.writeHead(204, { 'cache-control': 'no-store' });
      res.end();
      return;
    }
    if (method !== 'GET') return sendJson(res, 405, { error: 'method' });
    const to = url.searchParams.get('to')?.trim().toLowerCase();
    const all = [...store.list()].reverse();
    const messages = to ? all.filter((m) => m.to.includes(to)) : all;
    return sendJson(res, 200, { messages });
  }
  if (url.pathname === '/') {
    if (method !== 'GET') return sendJson(res, 405, { error: 'method' });
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
    });
    res.end(renderIndex([...store.list()].reverse()));
    return;
  }
  sendJson(res, 404, { error: 'not_found' });
}

// --- Lifecycle --------------------------------------------------------------------------------

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
  });
}

/**
 * Starts the SMTP listener (greeting 220; EHLO/HELO, MAIL FROM, RCPT TO, DATA, RSET, NOOP, QUIT;
 * STARTTLS and AUTH answered 502; oversized DATA 552) and the HTTP listener.
 */
export async function startMailSink(options: MailSinkOptions): Promise<MailSink> {
  const log = options.log ?? ((line: string) => void process.stdout.write(`${line}\n`));
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const stored: SinkMessage[] = [];
  let nextId = 1;

  const deliver = (tx: Transaction, raw: Buffer): number => {
    const parsed = parseMailBytes(raw);
    const message: SinkMessage = {
      id: nextId++,
      receivedAt: new Date().toISOString(),
      from: tx.from ?? '',
      to: [...tx.to],
      subject: parsed.subject,
      text: parsed.text,
      html: parsed.html,
      contentType: parsed.contentType,
    };
    stored.push(message);
    while (stored.length > options.maxMessages) stored.shift();
    log(
      `mail-sink: message ${message.id} for ${message.to.length} recipient(s): ${JSON.stringify(message.subject)}`,
    );
    return message.id;
  };

  const sockets = new Set<Socket>();
  const smtp = createNetServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setTimeout(idleTimeoutMs, () => {
      socket.end('421 4.4.2 idle timeout\r\n');
      socket.destroySoon();
    });
    new SmtpSession(socket, options.maxMessageBytes, deliver);
  });
  const store = {
    list: (): readonly SinkMessage[] => stored,
    clear: (): void => {
      stored.length = 0;
    },
  };
  const http = createHttpServer((req, res) => {
    try {
      handleHttp(req, res, store);
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
      else res.end();
    }
  });

  let smtpPort: number;
  let httpPort: number;
  try {
    smtpPort = await listen(smtp, options.smtpPort, options.host);
    httpPort = await listen(http, options.httpPort, options.host);
  } catch (error) {
    await closeServer(smtp);
    await closeServer(http);
    throw error;
  }

  return {
    smtpPort,
    httpPort,
    messages: () => [...stored],
    close: async () => {
      for (const socket of sockets) socket.destroy();
      http.closeAllConnections();
      await Promise.all([closeServer(smtp), closeServer(http)]);
    },
  };
}

function envInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer in ${min}-${max}`);
  }
  return value;
}

/** Options from MAIL_SINK_* env variables (see the header). Throws on invalid values. */
export function mailSinkOptionsFromEnv(env: NodeJS.ProcessEnv): MailSinkOptions {
  return {
    host: env.MAIL_SINK_HOST?.trim() || '0.0.0.0',
    smtpPort: envInt(env, 'MAIL_SINK_SMTP_PORT', 2525, 0, 65535),
    httpPort: envInt(env, 'MAIL_SINK_HTTP_PORT', 8025, 0, 65535),
    maxMessages: envInt(env, 'MAIL_SINK_MAX_MESSAGES', 500, 1, 100_000),
    maxMessageBytes: envInt(env, 'MAIL_SINK_MAX_MESSAGE_BYTES', 1_048_576, 1024, 64 * 1_048_576),
  };
}

if (import.meta.main) {
  let options: MailSinkOptions;
  try {
    options = mailSinkOptionsFromEnv(process.env);
  } catch (error) {
    process.stderr.write(`mail-sink: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
  const sink = await startMailSink(options);
  process.stdout.write(
    `mail-sink: SMTP on ${options.host}:${sink.smtpPort}, HTTP on ${options.host}:${sink.httpPort} (dev only)\n`,
  );
  const stop = (): void => {
    void sink.close().then(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
