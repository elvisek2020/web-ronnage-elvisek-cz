/** Which clips a character plays: the shared animation sets and the overrides of its class, adapted to its body. */
import type { CharacterClip } from '@ronnage/content-schema';
import type { LoadedModel } from '../assets/asset-registry';
import type { RenderCatalog } from '../assets/catalog';
import type { LogicalClip } from './anim-state';
import type { ClipSet } from './animator';
import { clipRefCandidates, type CharacterLook } from './appearance-render';
import { clipForBody } from './clips';

/** The logical clips of a character (attack = the class attack clip). */
export function characterClipNames(look: CharacterLook): Record<LogicalClip, CharacterClip> {
  return {
    idle: 'idle',
    walk: 'walk',
    run: 'run',
    attack: look.attackClip,
    hit: 'hit',
    death: 'death',
  };
}

/** Animation asset ids a look may use (class overrides and shared clips), in first-use order. */
export function animationAssetIds(look: CharacterLook, catalog: RenderCatalog): string[] {
  const visuals = catalog.visuals.characters;
  const ids = new Set<string>();
  for (const name of Object.values(characterClipNames(look))) {
    for (const ref of clipRefCandidates(visuals, look.classId, name)) ids.add(ref.asset);
  }
  return [...ids];
}

/**
 * The clips of a look from loaded sets (asset id -> set): the class override first (M4.3.1 §6.2), the shared clip
 * when the override is unavailable.
 */
export function characterClips(
  look: CharacterLook,
  body: LoadedModel,
  sets: ReadonlyMap<string, LoadedModel>,
  catalog: RenderCatalog,
): ClipSet {
  const clips: ClipSet = {};
  const visuals = catalog.visuals.characters;
  for (const [logical, name] of Object.entries(characterClipNames(look)) as [
    LogicalClip,
    CharacterClip,
  ][]) {
    for (const ref of clipRefCandidates(visuals, look.classId, name)) {
      const source = sets.get(ref.asset);
      const clip = source?.animations.find((candidate) => candidate.name === ref.clip);
      if (!source || !clip) continue;
      clips[logical] = clipForBody(body.scene, source.scene, clip);
      break;
    }
  }
  return clips;
}
