import { describe, expect, it } from 'vitest';
import {
  extractPasswordResetToken,
  extractVerificationToken,
  fetchMessages,
  waitForMessage,
  type FetchLike,
} from './client';
import type { SinkMessage } from './sink';

const TOKEN = 'Zz9_-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function msg(id: number, to = 'hrac@ronnage.test'): SinkMessage {
  return {
    id,
    receivedAt: new Date(0).toISOString(),
    from: 'noreply@ronnage.test',
    to: [to],
    subject: 'Potvrď svůj účet v RonnAge',
    text: `http://127.0.0.1:8080/verify-email#token=${TOKEN}`,
    html: '',
    contentType: 'text/plain',
  };
}

function fakeFetch(responses: Array<() => Response>, urls: string[] = []): FetchLike {
  let call = 0;
  return (input) => {
    urls.push(input);
    const make = responses[Math.min(call++, responses.length - 1)];
    if (!make) return Promise.reject(new Error('no response'));
    return Promise.resolve(make());
  };
}

const json =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('extractVerificationToken', () => {
  it('finds a 43-character base64url token in the link', () => {
    expect(TOKEN).toHaveLength(43);
    expect(
      extractVerificationToken(`Klikni:\r\nhttps://hra.example/verify-email#token=${TOKEN}\r\n`),
    ).toBe(TOKEN);
  });

  it('rejects other lengths and other paths', () => {
    expect(extractVerificationToken(`/verify-email#token=${TOKEN}x`)).toBeNull();
    expect(extractVerificationToken(`/verify-email#token=${TOKEN.slice(1)}`)).toBeNull();
    expect(extractVerificationToken(`/reset#token=${TOKEN}`)).toBeNull();
    // The pre-fragment link shape (token in the query string) is no longer produced.
    expect(extractVerificationToken(`/verify-email?token=${TOKEN}`)).toBeNull();
    expect(extractVerificationToken('')).toBeNull();
  });
});

describe('extractPasswordResetToken', () => {
  it('finds a 43-character base64url token in the reset link', () => {
    expect(
      extractPasswordResetToken(
        `Nové heslo:\r\nhttps://hra.example/reset-password#token=${TOKEN}\r\n`,
      ),
    ).toBe(TOKEN);
  });

  it('rejects other lengths, other paths and query-string links', () => {
    expect(extractPasswordResetToken(`/reset-password#token=${TOKEN}x`)).toBeNull();
    expect(extractPasswordResetToken(`/reset-password#token=${TOKEN.slice(1)}`)).toBeNull();
    expect(extractPasswordResetToken(`/verify-email#token=${TOKEN}`)).toBeNull();
    expect(extractPasswordResetToken(`/reset-password?token=${TOKEN}`)).toBeNull();
    expect(extractPasswordResetToken('')).toBeNull();
  });

  it('is not confused by a verification link in the same text', () => {
    const other = 'B'.repeat(43);
    const text = `/verify-email#token=${other}\n/reset-password#token=${TOKEN}`;
    expect(extractPasswordResetToken(text)).toBe(TOKEN);
    expect(extractVerificationToken(text)).toBe(other);
  });
});

describe('fetchMessages', () => {
  it('queries by lower-cased recipient and sorts newest first', async () => {
    const urls: string[] = [];
    const messages = await fetchMessages(
      'http://sink.test:8025/',
      'Hrac@Ronnage.Test',
      fakeFetch([json({ messages: [msg(1), msg(3), msg(2)] })], urls),
    );
    expect(messages.map((m) => m.id)).toEqual([3, 2, 1]);
    expect(urls).toEqual(['http://sink.test:8025/messages?to=hrac%40ronnage.test']);
  });

  it('explains an unreachable sink and a foreign body', async () => {
    const down: FetchLike = () => Promise.reject(new TypeError('fetch failed'));
    await expect(fetchMessages('http://127.0.0.1:9', 'a@ronnage.test', down)).rejects.toThrow(
      /unreachable.*docker compose up -d mailsink/,
    );
    await expect(
      fetchMessages('http://x', 'a@ronnage.test', fakeFetch([json({ nope: true })])),
    ).rejects.toThrow(/unexpected GET \/messages body/);
    await expect(
      fetchMessages('http://x', 'a@ronnage.test', fakeFetch([json({}, 500)])),
    ).rejects.toThrow(/answered 500/);
  });
});

describe('waitForMessage', () => {
  it('polls until a message newer than afterId arrives', async () => {
    const message = await waitForMessage('http://x', 'hrac@ronnage.test', {
      afterId: 4,
      pollMs: 1,
      fetch: fakeFetch([
        json({ messages: [] }),
        json({ messages: [msg(4)] }),
        json({ messages: [msg(4), msg(5)] }),
      ]),
    });
    expect(message.id).toBe(5);
  });

  it('rejects after the timeout', async () => {
    await expect(
      waitForMessage('http://x', 'hrac@ronnage.test', {
        timeoutMs: 20,
        pollMs: 5,
        fetch: fakeFetch([json({ messages: [] })]),
      }),
    ).rejects.toThrow(/no e-mail for hrac@ronnage.test/);
  });
});
