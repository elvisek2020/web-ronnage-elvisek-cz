/**
 * M4.7 Deník (docs/milestones/M4.7.md §10.5): local log lines of the own character's progress
 * from the owner messages `xp_gain`, `level_up`, `died` and the own `dead` flag going back to
 * false (respawn). Pure; the controller adds the entries to the chat model's Deník tab. Session
 * only (nothing is stored), at most `JOURNAL_CAP` entries; loot joins in M5.
 */
import type { DiedMessage, LevelUpMessage, XpGainMessage } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../i18n/translator';

/** Deník lines kept per world visit. */
export const JOURNAL_CAP = 200;

export interface JournalEntry {
  i18nKey: string;
  params?: MessageParams;
}

/** `+N zkušeností` (and SP); null for a kill that gave nothing. */
export function journalOfXpGain(message: XpGainMessage): JournalEntry | null {
  if (message.xp <= 0 && message.sp <= 0) return null;
  return message.sp > 0
    ? { i18nKey: 'ui.chat.journal_xp_sp', params: { xp: message.xp, sp: message.sp } }
    : { i18nKey: 'ui.chat.journal_xp', params: { xp: message.xp } };
}

export function journalOfLevelUp(message: LevelUpMessage): JournalEntry {
  return { i18nKey: 'ui.chat.journal_level_up', params: { level: message.level } };
}

/** Death with the killer's name: a mob's `killerNameKey` (translated) or a player's name. */
export function journalOfDeath(message: DiedMessage, t: Translate): JournalEntry {
  const killer = message.killerNameKey ? t(message.killerNameKey) : message.killerName;
  return killer
    ? { i18nKey: 'ui.chat.journal_died', params: { killer } }
    : { i18nKey: 'ui.chat.journal_died_unknown' };
}

/** Watches the own `dead` flag; a change from dead to alive is a respawn. */
export class RespawnTracker {
  private dead: boolean | null = null;

  /** Returns the respawn entry when the character came back to life. */
  update(dead: boolean): JournalEntry | null {
    const wasDead = this.dead;
    this.dead = dead;
    return wasDead === true && !dead ? { i18nKey: 'ui.chat.journal_respawned' } : null;
  }

  /** A new room: the first flag is not a change. */
  reset(): void {
    this.dead = null;
  }
}
