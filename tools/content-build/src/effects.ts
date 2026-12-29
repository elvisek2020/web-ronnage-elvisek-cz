/**
 * Checks of content/visuals/effects.yaml (docs/modules/client-effects.md): every name leads somewhere, nothing is left over, and
 * the biggest look fits into the pools. References only.
 */
import type { EffectsVisuals, FxSkill } from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

/** One look may take at most this share of the places: a fight plays several at once. */
const LARGEST_SHARE = 1 / 4;

export function checkEffects(
  { value, source }: Loaded<EffectsVisuals>,
  skills: ReadonlyMap<string, unknown>,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const used = new Set<string>();
  const name = (path: readonly PropertyKey[], look: string) => {
    used.add(look);
    if (!Object.hasOwn(value.looks, look))
      issues.push(issueAt(source, path, `unknown look ${look}`));
  };
  const parts = (path: readonly PropertyKey[], skill: FxSkill) => {
    for (const [part, look] of Object.entries(skill)) name([...path, part], look);
  };
  for (const [moment, look] of Object.entries(value.moments)) name(['moments', moment], look);
  for (const [part, look] of Object.entries(value.pebble ?? {})) name(['pebble', part], look);
  for (const [kind, look] of Object.entries(value.food ?? {}))
    for (const [part, id] of Object.entries(look)) name(['food', kind, part], id);
  for (const [family, skill] of Object.entries(value.families)) parts(['families', family], skill);
  for (const [id, skill] of Object.entries(value.skills)) {
    if (!skills.has(id)) issues.push(issueAt(source, ['skills', id], `unknown skill ${id}`));
    parts(['skills', id], skill);
  }
  for (const [id, look] of Object.entries(value.looks)) {
    const path = ['looks', id];
    if (!used.has(id)) issues.push(issueAt(source, path, 'no skill and no moment plays this look'));
    if (!Object.hasOwn(value.palettes, look.palette)) {
      issues.push(issueAt(source, [...path, 'palette'], `unknown palette ${look.palette}`));
    }
    const motes = look.layers.reduce((sum, layer) => {
      return sum + (layer.as === 'motes' ? layer.count : 0);
    }, 0);
    if (motes > value.pool.motes * LARGEST_SHARE) {
      issues.push(
        issueAt(source, [...path, 'layers'], `${motes} motes are over a quarter of the pool`),
      );
    }
  }
  return issues;
}
