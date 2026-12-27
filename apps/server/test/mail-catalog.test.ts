/**
 * M4.1: the verification e-mail rendered from the REAL catalog (content/i18n/cs.yaml through the
 * content pipeline), exactly as index.ts does at startup. Catches a key the server needs but the
 * catalog lacks, and a message whose parameters no longer match what the server passes, before
 * a deploy would refuse to start or send a broken e-mail.
 */
import { fileURLToPath } from 'node:url';
import { checkContent, formatIssues } from '@ronnage/content-build';
import { SERVER_I18N_KEYS } from '@ronnage/content-schema';
import { emailVerificationLink } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  buildVerificationEmail,
  createMailTranslator,
  VERIFICATION_EMAIL_I18N_KEYS,
} from '../src/mail';

const CONTENT_DIR = fileURLToPath(new URL('../../../content', import.meta.url));
/** Generated for tests only (43 base64url characters), not a real token. */
const TOKEN = 'CatalogTestToken_abcdefghijklmnopqrstuvwxyz';

async function realCatalog() {
  const result = await checkContent(CONTENT_DIR);
  if (!result.ok) throw new Error(`content check failed:\n${formatIssues(result.issues)}`);
  return result.bundle.i18n.cs;
}

describe('verification e-mail with the real content catalog', () => {
  it('content-build requires exactly the keys the server compiles', () => {
    expect([...SERVER_I18N_KEYS]).toEqual(
      expect.arrayContaining([...VERIFICATION_EMAIL_I18N_KEYS]),
    );
  });

  it('compiles every key at startup and renders both expiry forms', async () => {
    const catalog = await realCatalog();
    const t = createMailTranslator(catalog, VERIFICATION_EMAIL_I18N_KEYS);
    const link = emailVerificationLink('https://hra.example.test', TOKEN);
    expect(TOKEN).toHaveLength(43);

    for (const ttlS of [86_400, 3_600, 7_200, 18_000, 1_800, 60]) {
      const character = 'HostTichýRys'; // G1
      const message = buildVerificationEmail({ to: 'hrac@example.test', link, ttlS, character }, t);
      expect(message.text).toContain(character);
      expect(message.subject).toBe(catalog['email.verify.subject']);
      expect(message.text).toContain(link);
      expect(message.html).toContain(`href="${link}"`);
      // Every ICU placeholder was filled: no raw `{name}` or plural syntax reaches the inbox.
      for (const part of [message.subject, message.text, message.html]) {
        expect(part).not.toMatch(/\{[a-z_]+[,}]/);
      }
    }
  });
});
