/**
 * Figure rules from the render catalog (`content/visuals/characters.yaml` `rules`), with the
 * defaults used when the build has no catalog (tests, bundle without M4.3 parts).
 */
import type { FigureRules } from '@ronnage/content-schema';
import type { RenderCatalog } from '../assets/catalog';
import type { AnimRules } from './anim-state';

export const DEFAULT_FIGURE_RULES: FigureRules = {
  run_speed_mps: 3,
  idle_speed_mps: 0.2,
  crossfade_s: 0.18,
  attack_max_speedup: 2.5,
  character_height_m: 1.8,
};

export function figureRulesOf(catalog: RenderCatalog | null): FigureRules {
  return catalog?.visuals.characters.rules ?? DEFAULT_FIGURE_RULES;
}

export function animRulesOf(rules: FigureRules): AnimRules {
  return {
    runSpeedMps: rules.run_speed_mps,
    idleSpeedMps: rules.idle_speed_mps,
    crossfadeS: rules.crossfade_s,
    attackMaxSpeedup: rules.attack_max_speedup,
    // M4.5: run clip time scale reference (optional in the content).
    runClipSpeedMps: rules.run_clip_speed_mps ?? null,
  };
}
