/**
 * i18n keys the server renders itself (M4.1: the verification e-mail, apps/server/src/mail). The
 * single source of truth: content-build requires them in every catalog (`pnpm content:check`) and
 * the server compiles exactly these at startup (`createMailTranslator`), so the two can never
 * drift apart.
 */
export const VERIFICATION_EMAIL_I18N_KEYS = [
  'email.verify.subject',
  'email.verify.preheader',
  'email.verify.heading',
  'email.verify.intro',
  // G1: only in the mail of a guest, which says whose account it confirms.
  'email.verify.character',
  'email.verify.button',
  'email.verify.link_hint',
  'email.verify.text_link_hint',
  'email.verify.expiry_hours',
  'email.verify.expiry_minutes',
  'email.verify.ignore',
  'email.verify.signature',
  'email.verify.footer',
] as const;

/**
 * P1 (ADR 0018, docs/milestones/P1.md §3.6): the password reset e-mail. Same layout as the
 * verification e-mail (text + HTML, button + plain link, expiry), its own texts.
 */
export const PASSWORD_RESET_EMAIL_I18N_KEYS = [
  'email.reset.subject',
  'email.reset.preheader',
  'email.reset.heading',
  'email.reset.intro',
  'email.reset.button',
  'email.reset.link_hint',
  'email.reset.text_link_hint',
  'email.reset.expiry_hours',
  'email.reset.expiry_minutes',
  'email.reset.ignore',
  'email.reset.signature',
  'email.reset.footer',
] as const;

/** Every key server code renders (content-build checks they exist in each locale). */
export const SERVER_I18N_KEYS: readonly string[] = [
  ...VERIFICATION_EMAIL_I18N_KEYS,
  ...PASSWORD_RESET_EMAIL_I18N_KEYS,
];
