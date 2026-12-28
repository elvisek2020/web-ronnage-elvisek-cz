import { BRANCH_RULE_SCHEMAS } from '@ronnage/content-schema';

/**
 * P6 (docs/milestones/P6.md): keys of content/i18n/cs.ranks.yaml that code asks for and no content. Names and sentences of the ranks need no line here:
 * content/branches.yaml names them.
 */
export const RANKS_I18N_KEYS: readonly string[] = [
  // One tooltip line for every word there is.
  ...BRANCH_RULE_SCHEMAS.map(({ shape }) => `ui.answers.rule_${shape.kind.value}`),
  'ui.branch.learn.from_level',
  'ui.branch.learn.level_missing',
  'ui.branch.learn.all',
  'ui.branch.learn.enough_deeper',
  'ui.branch.learn.where_deeper',
  'npc_text.keeper_alzbeta.answer_deeper',
  'npc_text.keeper_alzbeta.answer_deeper_all',
];
