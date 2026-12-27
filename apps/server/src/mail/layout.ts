/**
 * Shared layout of the server's "one action link" e-mails (M4.1 verification, P1 password reset;
 * docs/milestones/M4.1.md §6.3, docs/milestones/P1.md §3.6): a plain-text part and an HTML part
 * (tables, inline styles, `color-scheme: light`, preheader, button + plain URL, everything
 * escaped). The texts come from the i18n catalog; the builders only pick the keys.
 */
import type { MailTranslate } from './types';

const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_MINUTE = 60;

/**
 * Fixed look of the HTML part. Light palette only (the e-mail declares `color-scheme: light`);
 * system fonts, no web fonts or images, so nothing is fetched from outside.
 */
const STYLE = {
  maxWidthPx: 560,
  pageBg: '#f3f0e8',
  cardBg: '#ffffff',
  border: '#e2ddd0',
  text: '#26231d',
  muted: '#6b6659',
  accent: '#2f6b3a',
  buttonText: '#ffffff',
  link: '#2f6b3a',
  font: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
} as const;

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text and attribute values (`& < > " '`). */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

/**
 * Expiry sentence: whole hours (`<prefix>.expiry_hours {hours}`) when the TTL is a multiple of an
 * hour, otherwise minutes rounded up (`<prefix>.expiry_minutes {minutes}`, at least 1).
 */
export function expiryText(keyPrefix: string, ttlS: number, t: MailTranslate): string {
  if (ttlS > 0 && ttlS % SECONDS_PER_HOUR === 0) {
    return t(`${keyPrefix}.expiry_hours`, { hours: ttlS / SECONDS_PER_HOUR });
  }
  return t(`${keyPrefix}.expiry_minutes`, {
    minutes: Math.max(1, Math.ceil(ttlS / SECONDS_PER_MINUTE)),
  });
}

/** The translated texts of one action e-mail. */
export interface ActionEmailTexts {
  readonly subject: string;
  readonly preheader: string;
  readonly heading: string;
  readonly intro: string;
  /** One more paragraph under the intro (G1: whose account the link confirms). */
  readonly note?: string;
  readonly button: string;
  readonly linkHint: string;
  /** Text-part variant of `linkHint` (the plain-text part has no button). */
  readonly textLinkHint: string;
  readonly expiry: string;
  readonly ignore: string;
  readonly signature: string;
  readonly footer: string;
}

/**
 * Reads `<prefix>.{subject, preheader, heading, intro, button, link_hint, text_link_hint, ignore,
 * signature, footer}` and the expiry sentence (`<prefix>.expiry_hours|expiry_minutes`).
 */
export function actionEmailTexts(
  keyPrefix: string,
  ttlS: number,
  t: MailTranslate,
): ActionEmailTexts {
  return {
    subject: t(`${keyPrefix}.subject`),
    preheader: t(`${keyPrefix}.preheader`),
    heading: t(`${keyPrefix}.heading`),
    intro: t(`${keyPrefix}.intro`),
    button: t(`${keyPrefix}.button`),
    linkHint: t(`${keyPrefix}.link_hint`),
    textLinkHint: t(`${keyPrefix}.text_link_hint`),
    expiry: expiryText(keyPrefix, ttlS, t),
    ignore: t(`${keyPrefix}.ignore`),
    signature: t(`${keyPrefix}.signature`),
    footer: t(`${keyPrefix}.footer`),
  };
}

/** True for an absolute http(s) URL (the only links the e-mails may carry). */
export function isHttpLink(link: string): boolean {
  return /^https?:\/\//.test(link);
}

/** The text/plain part: heading, intro, note, link hint + link line, expiry, ignore, signature, footer. */
export function renderActionText(texts: ActionEmailTexts, link: string): string {
  return [
    texts.heading,
    '',
    texts.intro,
    '',
    ...(texts.note ? [texts.note, ''] : []),
    texts.textLinkHint,
    link,
    '',
    texts.expiry,
    '',
    texts.ignore,
    '',
    texts.signature,
    '-- ',
    texts.footer,
    '',
  ].join('\n');
}

function paragraph(text: string, style: string): string {
  return `<p style="margin:0 0 16px 0;${style}">${escapeHtml(text)}</p>`;
}

/** The text/html part (every interpolated value escaped, the href too). */
export function renderActionHtml(texts: ActionEmailTexts, link: string): string {
  const s = STYLE;
  const href = escapeHtml(link);
  const bodyText = `font-family:${s.font};font-size:16px;line-height:24px;color:${s.text};`;
  const smallText = `font-family:${s.font};font-size:13px;line-height:20px;color:${s.muted};`;
  return `<!DOCTYPE html>
<html lang="cs" style="color-scheme:light;">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeHtml(texts.subject)}</title>
<style>:root{color-scheme:light;supported-color-schemes:light;}</style>
</head>
<body style="margin:0;padding:0;background-color:${s.pageBg};color-scheme:light;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${s.pageBg};">${escapeHtml(texts.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:${s.pageBg};">
<tr>
<td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${s.maxWidthPx}px;background-color:${s.cardBg};border:1px solid ${s.border};border-radius:8px;">
<tr>
<td style="padding:32px 32px 8px 32px;">
<h1 style="margin:0 0 16px 0;font-family:${s.font};font-size:24px;line-height:32px;font-weight:700;color:${s.text};">${escapeHtml(texts.heading)}</h1>
${[texts.intro, ...(texts.note ? [texts.note] : [])].map((text) => paragraph(text, bodyText)).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">
<tr>
<td align="center" bgcolor="${s.accent}" style="border-radius:6px;background-color:${s.accent};">
<a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 28px;font-family:${s.font};font-size:16px;line-height:24px;font-weight:700;color:${s.buttonText};text-decoration:none;border-radius:6px;">${escapeHtml(texts.button)}</a>
</td>
</tr>
</table>
${paragraph(texts.linkHint, smallText)}
<p style="margin:0 0 16px 0;${smallText}word-break:break-all;"><a href="${href}" target="_blank" rel="noopener" style="color:${s.link};text-decoration:underline;word-break:break-all;">${href}</a></p>
${paragraph(texts.expiry, bodyText)}
${paragraph(texts.ignore, bodyText)}
${paragraph(texts.signature, bodyText)}
</td>
</tr>
<tr>
<td style="padding:16px 32px 24px 32px;border-top:1px solid ${s.border};">
<p style="margin:0;${smallText}">${escapeHtml(texts.footer)}</p>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>
`;
}
