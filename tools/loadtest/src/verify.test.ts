import type { SinkMessage } from '@ronnage/mail-sink';
import { API_ROUTES } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { BotApi, BotFailure, type BotFetch } from './api';
import { verifyBotEmail } from './verify';

const EMAIL = 'bot-001@loadtest.ronnage.test';
const API = 'http://api.test';
const SINK = 'http://sink.test:8025';
const token = (c: string): string => c.repeat(43);

interface Fake {
  messages: SinkMessage[];
  /** Statuses of resend-verification in order (the last one repeats). */
  resend: number[];
  retryAfterS: number;
  verify: Record<string, 'verified' | 'already_verified' | 'invalid' | 'expired' | 'down'>;
  onResend?: () => SinkMessage;
  calls: string[];
}

function message(id: number, t: string): SinkMessage {
  return {
    id,
    receivedAt: new Date(0).toISOString(),
    from: 'noreply@ronnage.test',
    to: [EMAIL],
    subject: 'Potvrď svůj účet v RonnAge',
    text: `Odkaz: http://127.0.0.1:8080/verify-email#token=${t}\r\n`,
    html: '',
    contentType: 'multipart/alternative; boundary=x',
  };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(fake: Fake): BotFetch {
  return (input, init) => {
    const url = new URL(input);
    fake.calls.push(`${init?.method ?? 'GET'} ${url.host}${url.pathname}`);
    if (url.origin === SINK && url.pathname === '/messages') {
      if (url.searchParams.get('to') !== EMAIL) return Promise.resolve(json(200, { messages: [] }));
      return Promise.resolve(json(200, { messages: [...fake.messages].reverse() }));
    }
    if (url.pathname === API_ROUTES.resendVerification) {
      const status = fake.resend.length > 1 ? fake.resend.shift() : fake.resend[0];
      if (status === 204) {
        if (fake.onResend) fake.messages.push(fake.onResend());
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        json(429, {
          error: {
            code: 'rate_limited',
            i18nKey: 'error.too_many_attempts',
            params: { retryAfterS: fake.retryAfterS },
          },
        }),
      );
    }
    if (url.pathname === API_ROUTES.verifyEmail) {
      const { token: t } = JSON.parse(init?.body as string) as { token: string };
      const outcome = fake.verify[t] ?? 'invalid';
      if (outcome === 'down') return Promise.resolve(json(500, {}));
      if (outcome === 'invalid') {
        return Promise.resolve(
          json(400, { error: { code: 'verification_token_invalid', i18nKey: 'k' } }),
        );
      }
      if (outcome === 'expired') {
        return Promise.resolve(
          json(410, { error: { code: 'verification_token_expired', i18nKey: 'k' } }),
        );
      }
      return Promise.resolve(json(200, { status: outcome }));
    }
    return Promise.resolve(json(404, {}));
  };
}

function setup(partial: Partial<Fake>): { fake: Fake; run: () => Promise<void> } {
  const fake: Fake = {
    messages: [],
    resend: [204],
    retryAfterS: 1,
    verify: {},
    calls: [],
    ...partial,
  };
  const f = fakeFetch(fake);
  const run = () =>
    verifyBotEmail(EMAIL, 'test-access-token', {
      api: new BotApi(API, f),
      sinkUrl: SINK,
      fetch: f,
      sleep: () => Promise.resolve(),
      graceMs: 0,
      mailTimeoutMs: 0,
    });
  return { fake, run };
}

describe('verifyBotEmail', () => {
  it('confirms with the newest e-mail already in the sink', async () => {
    const { fake, run } = setup({
      messages: [message(1, token('a')), message(2, token('b'))],
      verify: { [token('b')]: 'verified' },
    });
    await run();
    expect(fake.calls).not.toContain(`POST api.test${API_ROUTES.resendVerification}`);
  });

  it('resends when the sink has nothing, waiting out one cooldown', async () => {
    const { fake, run } = setup({
      resend: [429, 204],
      onResend: () => message(1, token('c')),
      verify: { [token('c')]: 'already_verified' },
    });
    await run();
    expect(fake.calls.filter((c) => c.endsWith(API_ROUTES.resendVerification))).toHaveLength(2);
  });

  it('retries once with a newer link after a superseded one', async () => {
    const { run } = setup({
      messages: [message(1, token('d'))],
      onResend: () => message(2, token('e')),
      verify: { [token('d')]: 'invalid', [token('e')]: 'verified' },
    });
    await expect(run()).resolves.toBeUndefined();
  });

  it('fails with grouped BotFailure messages', async () => {
    const expired = setup({
      messages: [message(1, token('f'))],
      onResend: () => message(2, token('g')),
      verify: { [token('f')]: 'expired', [token('g')]: 'expired' },
    });
    await expect(expired.run()).rejects.toThrow(new BotFailure('verify: newest link expired'));

    const daily = setup({ resend: [429], retryAfterS: 3600 });
    await expect(daily.run()).rejects.toThrow(/daily limit/);

    const silent = setup({ resend: [204] });
    await expect(silent.run()).rejects.toThrow(/no e-mail in the mail sink/);

    const noLink = setup({ messages: [{ ...message(1, ''), text: 'nothing here' }] });
    await expect(noLink.run()).rejects.toThrow('verify: e-mail without a verification link');

    const down = setup({ messages: [message(1, token('h'))], verify: { [token('h')]: 'down' } });
    await expect(down.run()).rejects.toThrow('verify: 500');
  });

  it('reports an unreachable sink', async () => {
    await expect(
      verifyBotEmail(EMAIL, 'test-access-token', {
        api: new BotApi(API, () => Promise.reject(new Error('unused'))),
        sinkUrl: SINK,
        fetch: () => Promise.reject(new TypeError('fetch failed')),
        sleep: () => Promise.resolve(),
        graceMs: 0,
      }),
    ).rejects.toThrow(/verify: mail sink .* unreachable/);
  });
});

describe('BotApi.session', () => {
  it('returns the access token and emailVerified of the login', async () => {
    const api = new BotApi(API, () =>
      Promise.resolve(
        json(200, {
          accessToken: 'test-access-token',
          expiresInS: 900,
          account: {
            id: '00000000-0000-4000-8000-000000000001',
            email: EMAIL,
            emailVerified: false,
          },
        }),
      ),
    );
    await expect(api.session(EMAIL, 'unused-test-only')).resolves.toEqual({
      accessToken: 'test-access-token',
      emailVerified: false,
    });
  });
});
