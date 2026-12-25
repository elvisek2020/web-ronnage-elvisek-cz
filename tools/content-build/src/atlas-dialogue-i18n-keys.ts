/**
 * i18n keys of M4.17 the client renders itself (atlas, tabs of the conversation;
 * docs/milestones/M4.17.md §M, §D). Texts: content/i18n/cs.atlas.yaml. Required by content-build.
 */
export const ATLAS_DIALOGUE_I18N_KEYS = [
  'ui.atlas.hint',
  'ui.atlas.jump.title',
  'ui.atlas.jump.hint',
  // M4.20: tabs of the conversation.
  'ui.npc.tabs',
  'ui.npc.tab.quests',
  'ui.npc.tab.shop',
  'ui.npc.tab.ask',
  'ui.npc.tab.leave',
  'ui.npc.waiting',
  'ui.npc.list.hand_in',
  'ui.npc.list.take',
  'ui.npc.none.quests',
  'ui.npc.none.shop',
  'ui.npc.none.ask',
  'ui.npc.open_shop',
  'ui.npc.open_shop_note',
  'ui.npc.more',
] as const;
