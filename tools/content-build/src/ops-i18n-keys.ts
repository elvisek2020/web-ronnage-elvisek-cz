/**
 * i18n keys of the P1 client features (password reset screens, bug report dialog;
 * docs/milestones/P1.md §7). Own list and own dotted blocks in cs.yaml (`ui.reset:`,
 * `ui.bug_report:`) so that parallel milestones touching the older keys merge cleanly. Required by
 * content-build. The bug report category keys follow `BUG_REPORT_CATEGORIES` of @ronnage/protocol.
 */
import { BUG_REPORT_CATEGORIES } from '@ronnage/protocol';

export const OPS_I18N_KEYS: readonly string[] = [
  'ui.reset.forgot_link',
  'ui.reset.forgot_title',
  'ui.reset.forgot_text',
  'ui.reset.forgot_submit',
  'ui.reset.forgot_sent',
  'ui.reset.forgot_sent_hint',
  'ui.reset.validity_hours',
  'ui.reset.validity_minutes',
  'ui.reset.back_to_login',
  'ui.reset.title',
  'ui.reset.text',
  'ui.reset.password',
  'ui.reset.password_confirm',
  'ui.reset.submit',
  'ui.reset.success',
  'ui.reset.missing_token',
  'ui.reset.request_new',
  'ui.reset.login',
  'ui.bug_report.menu_item',
  'ui.bug_report.title',
  'ui.bug_report.intro',
  'ui.bug_report.description',
  'ui.bug_report.description_hint',
  'ui.bug_report.counter',
  'ui.bug_report.too_short',
  'ui.bug_report.too_long',
  'ui.bug_report.category_label',
  'ui.bug_report.category_none',
  ...BUG_REPORT_CATEGORIES.map((category) => `ui.bug_report.category.${category}`),
  'ui.bug_report.view',
  'ui.bug_report.privacy',
  'ui.bug_report.submit',
  'ui.bug_report.cancel',
  'ui.bug_report.sending',
  'ui.bug_report.sent',
  'ui.bug_report.close',
];
