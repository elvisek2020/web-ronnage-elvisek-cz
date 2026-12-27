/**
 * i18n keys of the seven buckles (V3, docs/milestones/V3.md, ADR 0097) beside the refusals `error.buckles.*`, which are required through
 * `BUCKLE_REJECT_REASONS`. Texts: content/i18n/cs.buckles.yaml.
 */
export const BUCKLES_I18N_KEYS = [
  'npc_text.smith_radim.buckles',
  'ui.npc.tab.buckles',
  // The tab „Přezky“ and the line of the window Postava (apps/client/src/ui/buckles).
  'ui.buckles.places',
  'ui.buckles.purse',
  'ui.buckles.grains',
  'ui.buckles.stat.patk',
  'ui.buckles.stat.pdef',
  'ui.buckles.stat.matk',
  'ui.buckles.stat.mdef',
  'ui.buckles.stat.atk_speed_pct',
  'ui.buckles.stat.max_hp',
  'ui.buckles.stat.max_mp',
  'ui.buckles.whole',
  'ui.buckles.temper',
  'ui.buckles.full',
  'ui.buckles.working',
  'ui.buckles.question',
  'ui.buckles.confirm',
  'ui.buckles.cancel',
  'ui.buckles.tempered',
  'ui.buckles.sum',
  'ui.buckles.worn',
  'ui.buckles.no_answer',
  'ui.buckles.no_step',
  'ui.buckles.has_step',
  'ui.buckles.next_step',
] as const;
