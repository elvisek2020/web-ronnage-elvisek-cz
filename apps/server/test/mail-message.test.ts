import type { I18nCatalog } from '@ronnage/content-schema';
import { emailVerificationLink } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  buildVerificationEmail,
  createMailTranslator,
  VERIFICATION_EMAIL_I18N_KEYS,
  type MailTranslate,
} from '../src/mail';
import { escapeHtml, verificationExpiryText } from '../src/mail/verification-email';

/** Same ICU shapes as `email.verify.*` in content/i18n/cs.yaml (plural one/few/other). */
const TEST_MAIL_CATALOG: I18nCatalog = {
  'email.verify.subject': 'Potvrď svůj účet v RonnAge',
  'email.verify.preheader': 'Jedno kliknutí a můžeš vstoupit do hry.',
  'email.verify.heading': 'Vítej v RonnAge',
  'email.verify.intro': 'Díky za registraci! Zbývá jen potvrdit, že tahle adresa patří tobě.',
  'email.verify.character': 'Odkaz patří k postavě {name}.',
  'email.verify.button': 'Potvrdit e-mail',
  'email.verify.link_hint': 'Pokud tlačítko nefunguje, zkopíruj do prohlížeče tento odkaz:',
  'email.verify.text_link_hint': 'Účet potvrdíš otevřením tohoto odkazu v prohlížeči:',
  'email.verify.expiry_hours':
    '{hours, plural, one {Odkaz platí # hodinu.} few {Odkaz platí # hodiny.} other {Odkaz platí # hodin.}}',
  'email.verify.expiry_minutes':
    '{minutes, plural, one {Odkaz platí # minutu.} few {Odkaz platí # minuty.} other {Odkaz platí # minut.}}',
  'email.verify.ignore': 'Pokud registrace nebyla od tebe, tuto zprávu ignoruj.',
  'email.verify.signature': 'Tým RonnAge',
  'email.verify.footer': 'Tuto zprávu poslal server hry RonnAge automaticky.',
};

/** A syntactically valid token (43 base64url characters); generated for tests, not secret. */
const TOKEN = 'TestOnlyToken_abcdefghijklmnopqrstuvwxyz0-9';
const LINK = emailVerificationLink('https://hra.example.test', TOKEN);
const DAY_S = 24 * 3600;

function translator(catalog: I18nCatalog = TEST_MAIL_CATALOG): MailTranslate {
  return createMailTranslator(catalog, VERIFICATION_EMAIL_I18N_KEYS);
}

describe('createMailTranslator', () => {
  it('formats plain messages and Czech plurals (one / few / other)', () => {
    const t = translator();
    expect(t('email.verify.signature')).toBe('Tým RonnAge');
    expect(t('email.verify.expiry_hours', { hours: 1 })).toBe('Odkaz platí 1 hodinu.');
    expect(t('email.verify.expiry_hours', { hours: 2 })).toBe('Odkaz platí 2 hodiny.');
    expect(t('email.verify.expiry_hours', { hours: 5 })).toBe('Odkaz platí 5 hodin.');
    expect(t('email.verify.expiry_minutes', { minutes: 1 })).toBe('Odkaz platí 1 minutu.');
    expect(t('email.verify.expiry_minutes', { minutes: 3 })).toBe('Odkaz platí 3 minuty.');
    expect(t('email.verify.expiry_minutes', { minutes: 30 })).toBe('Odkaz platí 30 minut.');
  });

  it('fails at creation when a required key is missing', () => {
    const catalog: Record<string, string> = { ...TEST_MAIL_CATALOG };
    delete catalog['email.verify.button'];
    expect(() => translator(catalog)).toThrow(/email\.verify\.button/);
  });

  it('fails at creation when a required message does not parse', () => {
    const catalog = { ...TEST_MAIL_CATALOG, 'email.verify.expiry_hours': '{hours, plural, one {' };
    expect(() => translator(catalog)).toThrow(/email\.verify\.expiry_hours/);
  });

  it('throws for an unknown key and for missing parameters at format time', () => {
    const t = translator();
    expect(() => t('email.verify.nope')).toThrow(/email\.verify\.nope/);
    expect(() => t('email.verify.expiry_hours')).toThrow();
  });

  it('formats optional (not required) keys of the catalog lazily', () => {
    const t = createMailTranslator({ ...TEST_MAIL_CATALOG, 'email.extra': 'Ahoj {name}' }, []);
    expect(t('email.extra', { name: 'Brumla' })).toBe('Ahoj Brumla');
  });
});

describe('verificationExpiryText', () => {
  const t = translator();

  it('uses hours for whole hours', () => {
    expect(verificationExpiryText(DAY_S, t)).toBe('Odkaz platí 24 hodin.');
    expect(verificationExpiryText(3600, t)).toBe('Odkaz platí 1 hodinu.');
    expect(verificationExpiryText(2 * 3600, t)).toBe('Odkaz platí 2 hodiny.');
    expect(verificationExpiryText(5 * 3600, t)).toBe('Odkaz platí 5 hodin.');
  });

  it('uses minutes (rounded up) otherwise', () => {
    expect(verificationExpiryText(300, t)).toBe('Odkaz platí 5 minut.');
    expect(verificationExpiryText(90 * 60, t)).toBe('Odkaz platí 90 minut.');
    expect(verificationExpiryText(121, t)).toBe('Odkaz platí 3 minuty.');
    expect(verificationExpiryText(60, t)).toBe('Odkaz platí 1 minutu.');
  });
});

describe('escapeHtml', () => {
  it('escapes & < > " and \'', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
});

describe('buildVerificationEmail', () => {
  const t = translator();
  const message = buildVerificationEmail({ to: 'hrac@example.test', link: LINK, ttlS: DAY_S }, t);

  it('fills the envelope fields', () => {
    expect(message).toMatchObject({
      kind: 'verify_email',
      to: 'hrac@example.test',
      subject: 'Potvrď svůj účet v RonnAge',
      actionUrl: LINK,
    });
  });

  it('text part: texts in order, link on its own line, expiry, signature delimiter', () => {
    const lines = message.text.split('\n');
    expect(lines).toContain(LINK);
    expect(lines.indexOf(LINK)).toBe(
      lines.indexOf(TEST_MAIL_CATALOG['email.verify.text_link_hint']!) + 1,
    );
    // the plain-text part has no button, so it never mentions one
    expect(message.text).not.toContain(TEST_MAIL_CATALOG['email.verify.link_hint']!);
    expect(lines[0]).toBe('Vítej v RonnAge');
    expect(message.text).toContain('Odkaz platí 24 hodin.');
    expect(message.text).toContain('Tým RonnAge\n-- \nTuto zprávu');
    expect(message.text).not.toMatch(/<[a-z]/i);
  });

  it('HTML part: document head, light colour scheme, preheader, button and plain URL', () => {
    const html = message.html;
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="cs"');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html).toContain('<meta name="supported-color-schemes" content="light">');
    expect(html).toContain('<title>Potvrď svůj účet v RonnAge</title>');
    expect(html).toMatch(/<div style="display:none;[^"]*">Jedno kliknutí/);
    expect(html).toContain('role="presentation"');
    expect(html).toContain('max-width:560px');
    // Button: link inside a coloured table cell with the button text.
    expect(html).toMatch(
      /<td[^>]*background-color:#[0-9a-f]{6};[^>]*>\s*<a href="https:\/\/hra\.example\.test\/verify-email#token=TestOnlyToken[^"]*"[^>]*>Potvrdit e-mail<\/a>/,
    );
    // Plain URL: an <a> whose visible text is the URL itself.
    expect(html).toContain(`>${LINK}</a>`);
    expect(html).toContain('word-break:break-all');
    expect(html).toContain('Odkaz platí 24 hodin.');
    expect(html).toContain('Tým RonnAge');
  });

  it('HTML part has no external resources or scripts', () => {
    expect(message.html).not.toMatch(/<img|<script|<link|<iframe|url\(|@import/i);
    const hrefs = [...message.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual([LINK, LINK]);
    expect(message.html).not.toMatch(/src=/i);
  });

  it('states the expiry in minutes for a TTL that is not whole hours', () => {
    const short = buildVerificationEmail({ to: 'a@example.test', link: LINK, ttlS: 1800 }, t);
    expect(short.text).toContain('Odkaz platí 30 minut.');
    expect(short.html).toContain('Odkaz platí 30 minut.');
  });

  it('HTML-escapes every interpolated value, the href too', () => {
    const hostile = createMailTranslator(
      {
        ...TEST_MAIL_CATALOG,
        'email.verify.heading': 'Vítej <b>"hráči"</b> & \'spol\'',
        'email.verify.button': '<script>alert(1)</script>',
      },
      VERIFICATION_EMAIL_I18N_KEYS,
    );
    const link = 'https://hra.example.test/verify-email?token=x&a="b"<c>';
    const mail = buildVerificationEmail({ to: 'a@example.test', link, ttlS: DAY_S }, hostile);
    expect(mail.html).toContain('Vítej &lt;b&gt;&quot;hráči&quot;&lt;/b&gt; &amp; &#39;spol&#39;');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain(
      'href="https://hra.example.test/verify-email?token=x&amp;a=&quot;b&quot;&lt;c&gt;"',
    );
    expect(mail.html).not.toContain('"b"<c>');
    // The text part is plain text: no escaping there.
    expect(mail.text).toContain(link);
  });

  it('G1: the mail of a guest says which character it confirms, the one of a player nothing', () => {
    const input = { to: 'a@example.test', link: LINK, ttlS: DAY_S };
    const mail = buildVerificationEmail({ ...input, character: 'HostTichýRys' }, t);
    const line = 'Odkaz patří k postavě HostTichýRys.';
    const lines = mail.text.split('\n');
    expect(lines.indexOf(line)).toBe(lines.indexOf(TEST_MAIL_CATALOG['email.verify.intro']!) + 2);
    expect(mail.html).toContain(`${line}</p>`);
    const other = buildVerificationEmail(input, t);
    expect(other.text).toBe(mail.text.replace(`${line}\n\n`, ''));
    expect(other.html).toBe(message.html);
  });

  it('rejects a non-http(s) link', () => {
    expect(() =>
      buildVerificationEmail({ to: 'a@example.test', link: 'javascript:alert(1)', ttlS: DAY_S }, t),
    ).toThrow(/http/);
  });
});
