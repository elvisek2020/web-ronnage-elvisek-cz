import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SinkMessage } from '@ronnage/mail-sink';
import { API_ROUTES } from '@ronnage/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { E2eSession } from './session';
import { E2eHttp } from './http';
import { ensureVerified, otherContentHash, parseContentHash, retryAfterOf } from './verify';
import { catalogValue } from './verify-scenario';

const PLAYER = {
  label: 'T',
  email: 'e2e-t@ronnage.test',
  characterName: 'Testovka',
  classId: 'class.warden',
};
const token = (c: string): string => c.repeat(43);

interface FakeState {
  required: boolean;
  messages: SinkMessage[];
  /** Status codes answered by resend-verification, in order (last one repeats). */
  resend: number[];
  /** token → outcome of verify-email */
  verify: Map<string, 'verified' | 'already_verified' | 'invalid' | 'expired'>;
  /** Message pushed into the sink when a resend answers 204. */
  onResend?: () => SinkMessage;
  calls: string[];
}

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

function message(id: number, t: string): SinkMessage {
  return {
    id,
    receivedAt: new Date(0).toISOString(),
    from: 'noreply@ronnage.test',
    to: [PLAYER.email],
    subject: 'Potvrď svůj účet v RonnAge',
    text: `Odkaz:\r\nhttp://127.0.0.1:8080/verify-email#token=${t}\r\n`,
    html: '',
    contentType: 'multipart/alternative; boundary=x',
  };
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req) text += String(chunk);
  return text === '' ? null : (JSON.parse(text) as unknown);
}

/** One fake server for both the API and the mail sink (`/sink/messages`). */
async function fake(state: FakeState): Promise<string> {
  server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      state.calls.push(`${req.method} ${url.pathname}`);
      const json = (status: number, value?: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(value === undefined ? '' : JSON.stringify(value));
      };
      if (url.pathname === API_ROUTES.meta) {
        return json(200, {
          serverVersion: 'test',
          protocolVersion: 4,
          classes: [],
          character: { maxPerAccount: 1, nameMinLength: 3, nameMaxLength: 16, reservedNames: [] },
          emailVerification: { required: state.required, resendCooldownS: 60, linkTtlS: 86400 },
        });
      }
      if (url.pathname === '/sink/messages') {
        return json(200, { messages: [...state.messages].reverse() });
      }
      if (url.pathname === API_ROUTES.resendVerification) {
        const status = state.resend.length > 1 ? state.resend.shift() : state.resend[0];
        if (status === 204) {
          if (state.onResend) state.messages.push(state.onResend());
          res.writeHead(204).end();
          return;
        }
        return json(429, {
          error: {
            code: 'rate_limited',
            i18nKey: 'error.too_many_attempts',
            params: { retryAfterS: 0 },
          },
        });
      }
      if (url.pathname === API_ROUTES.verifyEmail) {
        const { token: t } = (await body(req)) as { token: string };
        const outcome = state.verify.get(t) ?? 'invalid';
        if (outcome === 'invalid') {
          return json(400, {
            error: {
              code: 'verification_token_invalid',
              i18nKey: 'error.verification_token_invalid',
            },
          });
        }
        if (outcome === 'expired') {
          return json(410, {
            error: {
              code: 'verification_token_expired',
              i18nKey: 'error.verification_token_expired',
            },
          });
        }
        return json(200, { status: outcome });
      }
      json(404, { error: { code: 'not_found', i18nKey: 'error.not_found' } });
    })();
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function session(emailVerified = false): E2eSession {
  return {
    accountId: '00000000-0000-4000-8000-000000000001',
    email: PLAYER.email,
    emailVerified,
    accessToken: 'test-access-token',
    refreshCookie: 'test-cookie',
  };
}

function state(partial: Partial<FakeState>): FakeState {
  return { required: true, messages: [], resend: [204], verify: new Map(), calls: [], ...partial };
}

async function run(s: FakeState, initial = session()): Promise<E2eSession> {
  const url = await fake(s);
  return ensureVerified(new E2eHttp(url), initial, PLAYER, {
    sinkUrl: `${url}/sink`,
    log: () => undefined,
  });
}

describe('ensureVerified', () => {
  it('does nothing for a verified session or when verification is off', async () => {
    const s = state({});
    expect((await run(s, session(true))).emailVerified).toBe(true);
    expect(s.calls).toEqual([]);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
    const off = state({ required: false });
    expect((await run(off)).emailVerified).toBe(false);
    expect(off.calls).toEqual([`GET ${API_ROUTES.meta}`]);
  });

  it('verifies with the newest message already in the sink', async () => {
    const s = state({
      messages: [message(1, token('a')), message(2, token('b'))],
      verify: new Map([[token('b'), 'verified']]),
    });
    expect((await run(s)).emailVerified).toBe(true);
    expect(s.calls).not.toContain(`POST ${API_ROUTES.resendVerification}`);
  });

  it('resends (waiting out one 429) when the sink has nothing', async () => {
    const s = state({
      resend: [429, 204],
      onResend: () => message(1, token('c')),
      verify: new Map([[token('c'), 'already_verified']]),
    });
    expect((await run(s)).emailVerified).toBe(true);
    expect(s.calls.filter((c) => c.endsWith(API_ROUTES.resendVerification))).toHaveLength(2);
  });

  it('retries once with a newer link when the first one was superseded', async () => {
    const s = state({
      messages: [message(1, token('d'))],
      onResend: () => message(2, token('e')),
      verify: new Map([
        [token('d'), 'invalid'],
        [token('e'), 'verified'],
      ]),
    });
    expect((await run(s)).emailVerified).toBe(true);
  });

  it('fails when the newer link is rejected too', async () => {
    const s = state({
      messages: [message(1, token('f'))],
      onResend: () => message(2, token('g')),
      verify: new Map([
        [token('f'), 'expired'],
        [token('g'), 'expired'],
      ]),
    });
    await expect(run(s)).rejects.toThrow(/still expired/);
  });
});

describe('retryAfterOf', () => {
  it('reads the body param, else the Retry-After header', () => {
    const base = { method: 'POST', path: '/x', status: 429 };
    expect(
      retryAfterOf({
        ...base,
        headers: new Headers(),
        body: { error: { code: 'rate_limited', i18nKey: 'k', params: { retryAfterS: 42 } } },
      }),
    ).toBe(42);
    expect(
      retryAfterOf({ ...base, headers: new Headers({ 'retry-after': '7' }), body: null }),
    ).toBe(7);
    expect(retryAfterOf({ ...base, headers: new Headers(), body: null })).toBeUndefined();
  });
});

describe('catalogValue', () => {
  const yaml = [
    'ui:',
    '  verify:',
    '    subject: Nope',
    'email:',
    '  # comment',
    '  verify:',
    "    subject: 'Potvrď svůj účet v ''RonnAge'''",
    '    heading: Vítej',
    '  other:',
    '    subject: "x"',
  ].join('\n');

  it('reads nested plain and quoted scalars', () => {
    expect(catalogValue(yaml, ['email', 'verify', 'subject'])).toBe("Potvrď svůj účet v 'RonnAge'");
    expect(catalogValue(yaml, ['email', 'verify', 'heading'])).toBe('Vítej');
    expect(catalogValue(yaml, ['email', 'other', 'subject'])).toBe('x');
    expect(catalogValue(yaml, ['ui', 'verify', 'subject'])).toBe('Nope');
    expect(catalogValue(yaml, ['email', 'verify', 'missing'])).toBeUndefined();
  });
});

describe('content hash (M6)', () => {
  it('reads the hash of a built client and skips only Vite dev', () => {
    expect(parseContentHash({ status: 200, body: '0123456789abcdef\n' })).toBe('0123456789abcdef');
    const viteDev = '<!doctype html><script type="module" src="/@vite/client"></script>';
    expect(parseContentHash({ status: 200, body: viteDev })).toBeNull();
  });

  it.each([
    [404, '0123456789abcdef'],
    [404, '<html>404 Not Found</html>'],
    [404, '<script src="/@vite/client"></script>'],
    [502, null],
    [200, null],
    [200, '0123456789ABCDEF'],
    // The SPA fallback of a built client: the file or its nginx location is gone.
    [200, '<!doctype html><script src="/assets/index-1a2b.js"></script>'],
  ])('fails on %i with %j instead of skipping', (status, body) => {
    expect(() => parseContentHash({ status, body })).toThrow(
      new RegExp(`^GET /content-hash\\.txt: ${status}.*16 hex digits`),
    );
  });

  it('makes another valid hash', () => {
    for (const hash of ['0123456789abcdef', 'f123456789abcdef']) {
      expect(otherContentHash(hash)).toMatch(/^[0-9a-f]{16}$/);
      expect(otherContentHash(hash)).not.toBe(hash);
    }
  });
});
