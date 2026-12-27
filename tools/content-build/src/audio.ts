/**
 * Checks of content/audio.yaml that need the rest of the content: sounds of skills that exist (R2.1); every creature has a voice, is a
 * person or is named silent, and every clip of a creature is a shipped file.
 */
import {
  type AssetManifest,
  type AudioManifest,
  CREATURE_KINDS,
  type Mob,
} from '@ronnage/content-schema';
import type { ContentIssue } from './issues';
import { issueAt, type Loaded } from './loaded';

export const checkAudio = (
  { value, source }: Loaded<AudioManifest>,
  skills: ReadonlyMap<string, unknown>,
  mobs: ReadonlyMap<string, Loaded<Mob>>,
  assets: Loaded<AssetManifest> | null | undefined,
): ContentIssue[] => {
  const issues = Object.keys(value.skills ?? {})
    .filter((id) => !skills.has(id))
    .map((id) => issueAt(source, ['skills', id], `unknown skill ${id}`));
  const { creatures } = value;
  if (!creatures) return issues;
  const kinds: readonly string[] = CREATURE_KINDS;
  for (const list of ['strong', 'silent'] as const) {
    for (const id of creatures[list]) {
      const model = mobs.get(id)?.value.appearance.model;
      const wrong = (message: string) => issues.push(issueAt(source, ['creatures', list], message));
      if (model === undefined) wrong(`unknown mob ${id}`);
      else if (model === 'person') wrong(`${id} is a person: people have words, not voices`);
      else if (list === 'strong' && !kinds.includes(model)) wrong(`${id}: ${model} has no voice`);
    }
  }
  for (const { value: mob, source: file } of mobs.values()) {
    const { model } = mob.appearance;
    if (model === 'person' || kinds.includes(model) || creatures.silent.includes(mob.id)) continue;
    const message = `${model} has no voice (CREATURE_KINDS), and ${mob.id} is not in creatures.silent of audio.yaml`;
    issues.push(issueAt(file, ['appearance', 'model'], message));
  }
  if (!assets) return issues;
  const shipped = new Set(Object.values(assets.value.files).map(({ file }) => file));
  for (const [kind, moments] of Object.entries(creatures.kinds)) {
    for (const [moment, files] of Object.entries(moments)) {
      for (const file of files ?? []) {
        if (!shipped.has(`audio/${file}`))
          issues.push(
            issueAt(source, ['creatures', 'kinds', kind, moment], `no such file ${file}`),
          );
      }
    }
  }
  return issues;
};
