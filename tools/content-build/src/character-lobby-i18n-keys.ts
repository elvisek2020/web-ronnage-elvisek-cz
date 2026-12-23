/**
 * i18n keys of M4.14 (docs/milestones/M4.14.md §8, ADR 0047): the character window
 * (`ui.character_window.*`), the character cards (`ui.lobby_card.*`) and the creation screen
 * (`ui.lobby_create.*`) of the lobby. Own list and own dotted blocks in cs.yaml so the parallel
 * M4.13 merges cleanly. Required by content-build.
 */
export const CHARACTER_LOBBY_I18N_KEYS: readonly string[] = [
  'ui.character_window.title',
  'ui.character_window.summary',
  'ui.character_window.close',
  'ui.character_window.xp',
  'ui.character_window.xp_value',
  'ui.character_window.xp_max',
  'ui.character_window.crit',
  'ui.character_window.atk_speed_value',
  'ui.character_window.figure_label',
  'ui.character_window.figure_hint',
  'ui.character_window.figure_unavailable',
  'ui.character_window.drop_here',
  'ui.character_window.preview_note',
  'ui.character_window.wrong_class',
  'ui.character_window.dead',
  'ui.character_window.hint',
  'ui.character_window.menu_label',
  'ui.lobby_card.meta',
  'ui.lobby_card.place',
  'ui.lobby_card.free_slots',
  'ui.lobby_create.back',
  'ui.lobby_create.section',
] as const;
