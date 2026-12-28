/**
 * i18n keys of H1 (docs/milestones/H1.md) that the client asks for and no content: the orders on the gate and the small finds of the castle Strážov.
 * Texts: content/i18n/cs.castle.yaml. People, quests, areas and stops need no line here, the content asks for them itself; what one sees at an object
 * of a quest (`quest_seen.*`) is kept complete by castle.test.ts.
 */
export const CASTLE_I18N_KEYS = [
  'ui.castle.orders',
  'ui.castle.bell.a1',
  'ui.castle.bell.a2',
  'ui.castle.bell.a3',
  'ui.castle.bell.a4',
  'ui.castle.bell.a5',
  'ui.castle.step',
  'ui.castle.embrasure',
] as const;
