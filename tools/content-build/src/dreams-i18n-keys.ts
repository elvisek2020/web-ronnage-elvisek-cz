/**
 * V1 (docs/milestones/V1.md, lane „rules“): what warm ground answers when nobody dreams there now. The client asks for
 * `<refusal>.<encounter.object.model>` first, so no content names them. Texts: content/i18n/cs.dreams.yaml.
 */
export const DREAMS_I18N_KEYS = [
  'error.encounter_unknown.warm_ground',
  'error.encounter_in_combat.warm_ground',
  'error.encounter_too_far.warm_ground',
  'error.encounter_not_needed.warm_ground',
  'error.encounter_busy.warm_ground',
] as const;
