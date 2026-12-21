import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SinkMessage } from '@ronnage/mail-sink';
import {
  AUTH_LIMITS,
  BUG_REPORT_LIMITS,
  BugReportRequestSchema,
  checkPassword,
} from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { freshReportPlayer, sampleBugReport } from './report-scenario';
import { checkResetMessage, freshResetIdentity, generatedPassword } from './reset-scenario';
import { catalogValue } from './verify-scenario';

const TOKEN = 'Zz9_-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const BASE = 'http://127.0.0.1:5295';
const LINK = `${BASE}/reset-password#token=${TOKEN}`;
const SUBJECT = 'Obnova hesla';

function resetMessage(overrides: Partial<SinkMessage> = {}): SinkMessage {
  return {
    id: 7,
    receivedAt: new Date(0).toISOString(),
    from: 'noreply@ronnage.test',
    to: ['e2e-reset-abc@ronnage.test'],
    subject: SUBJECT,
    text: `Nové heslo:\r\n${LINK}\r\n`,
    html: `<meta name="color-scheme" content="light"><a href="${LINK}">Nastavit</a><p>${LINK}</p>`,
    contentType: 'multipart/alternative; boundary="x"',
    ...overrides,
  };
}

describe('reset scenario helpers', () => {
  it('generates policy-conforming passwords and .test addresses', () => {
    const password = generatedPassword();
    expect(checkPassword(password)).toEqual({ ok: true });
    expect(password.length).toBeGreaterThanOrEqual(AUTH_LIMITS.passwordMinLength);
    expect(generatedPassword()).not.toBe(password);
    const { email, nobody } = freshResetIdentity();
    expect(email).toMatch(/^e2e-reset-[0-9a-f]{12}@ronnage\.test$/);
    expect(nobody).toMatch(/^e2e-nobody-[0-9a-f]{12}@ronnage\.test$/);
  });

  it('accepts a well-formed reset e-mail and returns its token', () => {
    expect(checkResetMessage(resetMessage(), SUBJECT, BASE)).toBe(TOKEN);
  });

  it('rejects a wrong subject, origin, query link, plain part or missing HTML link', () => {
    expect(() => checkResetMessage(resetMessage({ subject: 'Jiný' }), SUBJECT, BASE)).toThrow(
      /subject/,
    );
    expect(() => checkResetMessage(resetMessage(), SUBJECT, 'http://other.test')).toThrow(
      /PUBLIC_BASE_URL/,
    );
    expect(() =>
      checkResetMessage(resetMessage({ contentType: 'text/plain' }), SUBJECT, BASE),
    ).toThrow(/multipart/);
    expect(() =>
      checkResetMessage(
        resetMessage({ text: `${BASE}/reset-password?x=1#token=${TOKEN}` }),
        SUBJECT,
        BASE,
      ),
    ).toThrow(/no \/reset-password#token/);
    expect(() =>
      checkResetMessage(resetMessage({ html: '<p>color-scheme</p>' }), SUBJECT, BASE),
    ).toThrow(/href/);
  });

  it('reads email.reset.subject from the catalog', () => {
    const file = fileURLToPath(new URL('../../../content/i18n/cs.yaml', import.meta.url));
    const subject = catalogValue(readFileSync(file, 'utf8'), ['email', 'reset', 'subject']);
    expect(subject).toBeTruthy();
    const verify = catalogValue(readFileSync(file, 'utf8'), ['email', 'verify', 'subject']);
    expect(subject).not.toBe(verify);
  });
});

describe('report scenario helpers', () => {
  it('builds a letters-only character name within 3..16 on a .test address', () => {
    const player = freshReportPlayer(() => 0);
    expect(player.characterName).toBe('Hlasatelaaaaaaaa');
    expect(player.characterName.length).toBeLessThanOrEqual(16);
    expect(player.email).toMatch(/^e2e-report-[0-9a-f]{12}@ronnage\.test$/);
  });

  it('sends a report the protocol schema accepts (trimmed description)', () => {
    const body = sampleBugReport('6f1c2b8e-2d4a-4a57-9a1b-1f0e7f1c2d3e', 'zone.meadow', 10_000);
    const parsed = BugReportRequestSchema.safeParse(body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.description).toBe(parsed.data.description.trim());
      expect(parsed.data.context.errors).toHaveLength(2);
      expect(parsed.data.category).toBe('graphics');
    }
    expect(BugReportRequestSchema.safeParse(sampleBugReport(null, null, 10_000)).success).toBe(
      true,
    );
  });

  it('a 5-character description is rejected by the schema', () => {
    const body = sampleBugReport(null, null, 10_000);
    const short = 'x'.repeat(BUG_REPORT_LIMITS.descriptionMinLength - 5);
    expect(BugReportRequestSchema.safeParse({ ...body, description: short }).success).toBe(false);
  });
});
