/**
 * M4.16 (docs/milestones/M4.16.md §2.3, ADR 0055): what the chat says once after the default keys
 * changed. Pure: a line only for what really changed for this player (`controls.keysNotice`), from the
 * old key to the ones bound now, so that somebody who presses the old one knows why nothing happens.
 */
import type { Translate } from '../i18n/translator';
import {
  HOTBAR_KEY_ACTIONS,
  keyText,
  PRE_M416_DEFAULTS,
  type KeyActionId,
  type KeyBindings,
  type KeysNoticeChange,
  type MovedKeyAction,
} from './keymap';

export interface KeysNoticeLine {
  i18nKey: string;
  params?: Record<string, string>;
}

/** Value of a `select` parameter when there is no such key. */
const NONE = 'none';

/** `attackSlot` = 0-based slot of the bar with the attack, null = it is not on the bar. */
export function keysNoticeLines(
  changes: readonly KeysNoticeChange[],
  bindings: KeyBindings,
  attackSlot: number | null,
  t: Translate,
): KeysNoticeLine[] {
  const bound = (action: KeyActionId) => bindings[action].filter((code) => code !== null);
  const names = (codes: readonly string[]) =>
    codes.length > 0 ? codes.map((code) => keyText(code, t)).join(t('ui.keys.or')) : NONE;
  /** The key the action had, when it does not do it any more. */
  const lost = (action: MovedKeyAction) => {
    const [code] = PRE_M416_DEFAULTS[action];
    return bound(action).includes(code) ? NONE : keyText(code, t);
  };

  const lines: KeysNoticeLine[] = [];
  if (changes.includes('pickup') && bound('pickup').length > 0) {
    lines.push({
      i18nKey: 'ui.keys.changed_talk',
      params: { keys: names(bound('pickup')), old: lost('pickup') },
    });
  }
  if (changes.includes('attack')) {
    const slotKey = attackSlot === null ? undefined : HOTBAR_KEY_ACTIONS[attackSlot];
    const [key] = [...bound('attack'), ...(slotKey ? bound(slotKey) : [])];
    lines.push({
      i18nKey: 'ui.keys.changed_attack',
      params: { key: key === undefined ? NONE : keyText(key, t), old: lost('attack') },
    });
  }
  const shiftIsIdle = changes.includes('run_hold') && bound('run_hold').length === 0;
  if (changes.includes('always_run') || shiftIsIdle) {
    lines.push({
      i18nKey: 'ui.keys.changed_run',
      params: { shift: shiftIsIdle ? 'idle' : 'own', key: names(bound('run_toggle').slice(0, 1)) },
    });
  }
  const added = bound('inventory').filter((code) => code !== PRE_M416_DEFAULTS.inventory[0]);
  if (changes.includes('inventory') && added.length > 0) {
    lines.push({
      i18nKey: 'ui.keys.changed_bag',
      params: { key: names(added), old: keyText(PRE_M416_DEFAULTS.inventory[0], t) },
    });
  }
  return [...lines, { i18nKey: 'ui.keys.changed_back' }];
}
