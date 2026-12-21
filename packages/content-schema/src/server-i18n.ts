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
  'email.verify.button',
  'email.verify.link_hint',
  'email.verify.text_link_hint',
  'email.verify.expiry_hours',
  'email.verify.expiry_minutes',
  'email.verify.ignore',
  'email.verify.signature',
  'email.verify.footer',
] as const;

/** Every key server code renders (content-build checks they exist in each locale). */
export const SERVER_I18N_KEYS: readonly string[] = [...VERIFICATION_EMAIL_I18N_KEYS];
