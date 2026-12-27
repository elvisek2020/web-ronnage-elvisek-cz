/**
 * P1 (ADR 0018, docs/milestones/P1.md §3.6): the password reset e-mail. Same layout as the
 * verification e-mail (shared `mail/layout.ts`), texts `email.reset.*`, kind `reset_password`.
 * Rendered with a test catalog (exact strings) and with the REAL catalog from content/i18n/cs.yaml.
 */
import { fileURLToPath } from 'node:url';
import { checkContent, formatIssues } from '@ronnage/content-build';
import type { I18nCatalog } from '@ronnage/content-schema';
import { SERVER_I18N_KEYS } from '@ronnage/content-schema';
import { emailVerificationLink, passwordResetLink } from '@ronnage/protocol';
import { pino, type Logger } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  buildPasswordResetEmail,
  buildVerificationEmail,
  createMailer,
  createMailTranslator,
  PASSWORD_RESET_EMAIL_I18N_KEYS,
  VERIFICATION_EMAIL_I18N_KEYS,
  type MailTranslate,
} from '../src/mail';
import { escapeHtml } from '../src/mail/layout';
import { passwordResetExpiryText } from '../src/mail/password-reset-email';

/** Same ICU shapes as `email.reset.*` in content/i18n/cs.yaml (plural one/few/other). */
const RESET_CATALOG: I18nCatalog = {
  'email.reset.subject': 'Obnova hesla v RonnAge',
  'email.reset.preheader': 'Odkaz pro nastavení nového hesla.',
  'email.reset.heading': 'Nastav si nové heslo',
  'email.reset.intro': 'Někdo požádal o obnovu hesla k účtu s touto adresou.',
  'email.reset.button': 'Nastavit nové heslo',
  'email.reset.link_hint': 'Pokud tlačítko nefunguje, zkopíruj do prohlížeče tento odkaz:',
  'email.reset.text_link_hint': 'Nové heslo nastavíš po otevření tohoto odkazu:',
  'email.reset.expiry_hours':
    '{hours, plural, one {Odkaz platí # hodinu.} few {Odkaz platí # hodiny.} other {Odkaz platí # hodin.}}',
  'email.reset.expiry_minutes':
    '{minutes, plural, one {Odkaz platí # minutu.} few {Odkaz platí # minuty.} other {Odkaz platí # minut.}}',
  'email.reset.ignore': 'Pokud žádost nepřišla od tebe, tuto zprávu ignoruj.',
  'email.reset.signature': 'Tým RonnAge',
  'email.reset.footer': 'Tuto zprávu poslal server hry RonnAge automaticky.',
};

/** A syntactically valid token (43 base64url characters); generated for tests, not secret. */
const TOKEN = 'ResetTestToken_abcdefghijklmnopqrstuvwxyz09';
const LINK = passwordResetLink('https://hra.example.test', TOKEN);
const HOUR_S = 3600;

function translator(catalog: I18nCatalog = RESET_CATALOG): MailTranslate {
  return createMailTranslator(catalog, PASSWORD_RESET_EMAIL_I18N_KEYS);
}

describe('passwordResetExpiryText', () => {
  const t = translator();

  it('uses hours for whole hours (plurals 1 / 2 / 5)', () => {
    expect(passwordResetExpiryText(HOUR_S, t)).toBe('Odkaz platí 1 hodinu.');
    expect(passwordResetExpiryText(2 * HOUR_S, t)).toBe('Odkaz platí 2 hodiny.');
    expect(passwordResetExpiryText(5 * HOUR_S, t)).toBe('Odkaz platí 5 hodin.');
    expect(passwordResetExpiryText(24 * HOUR_S, t)).toBe('Odkaz platí 24 hodin.');
  });

  it('uses minutes rounded up otherwise (plurals 1 / 2 / 5)', () => {
    expect(passwordResetExpiryText(60, t)).toBe('Odkaz platí 1 minutu.');
    expect(passwordResetExpiryText(61, t)).toBe('Odkaz platí 2 minuty.');
    expect(passwordResetExpiryText(300, t)).toBe('Odkaz platí 5 minut.');
    expect(passwordResetExpiryText(600, t)).toBe('Odkaz platí 10 minut.');
    expect(passwordResetExpiryText(90 * 60, t)).toBe('Odkaz platí 90 minut.');
  });
});

describe('buildPasswordResetEmail', () => {
  const t = translator();
  const message = buildPasswordResetEmail({ to: 'hrac@example.test', link: LINK, ttlS: HOUR_S }, t);

  it('fills the envelope fields', () => {
    expect(LINK).toBe(`https://hra.example.test/reset-password#token=${TOKEN}`);
    expect(message).toMatchObject({
      kind: 'reset_password',
      to: 'hrac@example.test',
      subject: 'Obnova hesla v RonnAge',
      actionUrl: LINK,
    });
  });

  it('text part: texts in order, link on its own line, expiry, signature delimiter', () => {
    const lines = message.text.split('\n');
    expect(lines[0]).toBe('Nastav si nové heslo');
    expect(lines.indexOf(LINK)).toBe(
      lines.indexOf(RESET_CATALOG['email.reset.text_link_hint']!) + 1,
    );
    expect(message.text).not.toContain(RESET_CATALOG['email.reset.link_hint']!);
    expect(message.text).toContain('Odkaz platí 1 hodinu.');
    expect(message.text).toContain(RESET_CATALOG['email.reset.ignore']!);
    expect(message.text).toContain('Tým RonnAge\n-- \nTuto zprávu');
    expect(message.text).not.toMatch(/<[a-z]/i);
  });

  it('HTML part: light colour scheme, preheader, button and plain URL', () => {
    const html = message.html;
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="cs" style="color-scheme:light;">');
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toContain('<title>Obnova hesla v RonnAge</title>');
    expect(html).toMatch(/<div style="display:none;[^"]*">Odkaz pro nastavení nového hesla\./);
    expect(html).toMatch(
      /<td[^>]*background-color:#[0-9a-f]{6};[^>]*>\s*<a href="https:\/\/hra\.example\.test\/reset-password#token=ResetTestToken[^"]*"[^>]*>Nastavit nové heslo<\/a>/,
    );
    expect(html).toContain(`>${LINK}</a>`);
    expect(html).toContain(RESET_CATALOG['email.reset.link_hint']!);
    expect(html).toContain('Odkaz platí 1 hodinu.');
    expect(html).toContain('Tým RonnAge');
  });

  it('HTML part has exactly two links (button + plain URL) and no external resources', () => {
    expect(message.html).not.toMatch(/<img|<script|<link|<iframe|url\(|@import|src=/i);
    const hrefs = [...message.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual([LINK, LINK]);
  });

  it('states the expiry in minutes for a TTL that is not whole hours', () => {
    const short = buildPasswordResetEmail({ to: 'a@example.test', link: LINK, ttlS: 1800 }, t);
    expect(short.text).toContain('Odkaz platí 30 minut.');
    expect(short.html).toContain('Odkaz platí 30 minut.');
  });

  it('HTML-escapes every interpolated value, the href too', () => {
    const hostile = createMailTranslator(
      {
        ...RESET_CATALOG,
        'email.reset.heading': 'Heslo <b>"nové"</b> & \'tajné\'',
        'email.reset.button': '<script>alert(1)</script>',
        'email.reset.footer': '<img src=x>',
      },
      PASSWORD_RESET_EMAIL_I18N_KEYS,
    );
    const link = 'https://hra.example.test/reset-password?x=1&a="b"<c>';
    const mail = buildPasswordResetEmail({ to: 'a@example.test', link, ttlS: HOUR_S }, hostile);
    expect(mail.html).toContain(escapeHtml('Heslo <b>"nové"</b> & \'tajné\''));
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain(
      'href="https://hra.example.test/reset-password?x=1&amp;a=&quot;b&quot;&lt;c&gt;"',
    );
    expect(mail.text).toContain(link);
  });

  it('rejects a non-http(s) link', () => {
    expect(() =>
      buildPasswordResetEmail({ to: 'a@example.test', link: 'javascript:alert(1)', ttlS: 60 }, t),
    ).toThrow(/http/);
  });

  it('uses the same layout as the verification e-mail (only texts and kind differ)', () => {
    const verifyCatalog: I18nCatalog = Object.fromEntries(
      Object.entries(RESET_CATALOG).map(([key, value]) => [
        key.replace('email.reset.', 'email.verify.'),
        value,
      ]),
    );
    verifyCatalog['email.verify.character'] = 'Postava {name}.'; // G1: only the mail of a guest has it
    const verify = buildVerificationEmail(
      { to: 'hrac@example.test', link: LINK, ttlS: HOUR_S },
      createMailTranslator(verifyCatalog, VERIFICATION_EMAIL_I18N_KEYS),
    );
    expect(verify.kind).toBe('verify_email');
    expect(verify.text).toBe(message.text);
    expect(verify.html).toBe(message.html);
  });
});

describe('password reset e-mail with the real content catalog', () => {
  const CONTENT_DIR = fileURLToPath(new URL('../../../content', import.meta.url));

  it('content-build requires every key the reset e-mail uses', () => {
    expect([...SERVER_I18N_KEYS]).toEqual(
      expect.arrayContaining([...PASSWORD_RESET_EMAIL_I18N_KEYS]),
    );
  });

  it('compiles at startup and fills every placeholder for hour and minute TTLs', async () => {
    const result = await checkContent(CONTENT_DIR);
    if (!result.ok) throw new Error(`content check failed:\n${formatIssues(result.issues)}`);
    const catalog = result.bundle.i18n.cs;
    // index.ts compiles every server key at once.
    const t = createMailTranslator(catalog, SERVER_I18N_KEYS);
    for (const ttlS of [3_600, 7_200, 18_000, 86_400, 600, 1_800, 3_660]) {
      const mail = buildPasswordResetEmail({ to: 'hrac@example.test', link: LINK, ttlS }, t);
      expect(mail.subject).toBe(catalog['email.reset.subject']);
      expect(mail.text).toContain(LINK);
      expect(mail.html).toContain(`href="${LINK}"`);
      for (const part of [mail.subject, mail.text, mail.html]) {
        expect(part).not.toMatch(/\{[a-z_]+[,}]/);
      }
    }
    // The verification e-mail differs (subject), so E2E can tell the two apart in the sink.
    const verify = buildVerificationEmail(
      {
        to: 'hrac@example.test',
        link: emailVerificationLink('https://hra.example.test', TOKEN),
        ttlS: 86_400,
      },
      t,
    );
    expect(verify.subject).not.toBe(catalog['email.reset.subject']);
  });
});

describe('log transport with a reset e-mail', () => {
  it('logs the action link generically (not as a verification link)', async () => {
    const lines: { msg?: string; kind?: string; url?: string }[] = [];
    const logger: Logger = pino(
      { level: 'trace' },
      { write: (chunk: string) => void lines.push(JSON.parse(chunk) as (typeof lines)[number]) },
    );
    const mailer = createMailer({ kind: 'log' }, logger, 'development');
    const mail = buildPasswordResetEmail(
      { to: 'hrac@example.test', link: LINK, ttlS: HOUR_S },
      translator(),
    );
    await expect(mailer.send(mail)).resolves.toBe('logged');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      kind: 'reset_password',
      url: LINK,
      msg: 'e-mail not sent (no SMTP_HOST): action link',
    });
    expect(lines[0]?.msg).not.toMatch(/verification/);
    expect(JSON.stringify(lines)).not.toContain('hrac@example.test');
  });
});
