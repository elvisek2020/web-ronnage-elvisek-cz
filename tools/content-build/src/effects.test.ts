import { join, resolve } from 'node:path';
import {
  BalanceSchema,
  CharacterVisualsSchema,
  type EffectsVisuals,
  EffectsVisualsSchema,
  SKILL_VFX,
} from '@ronnage/content-schema';
import { readdir } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkEffects } from './effects';
import { loadYamlFile, type YamlFile } from './yaml-file';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');
const FILE = 'visuals/effects.yaml';

describe('checkEffects over the real looks', () => {
  let source: YamlFile;
  let real: EffectsVisuals;
  let skills: ReadonlyMap<string, unknown>;

  beforeAll(async () => {
    const result = await loadYamlFile(join(REAL_CONTENT, FILE), FILE);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    source = result.yaml;
    real = EffectsVisualsSchema.parse(source.data);
    const files = await readdir(join(REAL_CONTENT, 'skills'));
    skills = new Map(files.map((name) => [`skill.${name.replace('.yaml', '')}`, null]));
  });

  const issuesOf = (edit: (draft: EffectsVisuals) => void) => {
    const draft = structuredClone(real);
    edit(draft);
    return checkEffects({ value: draft, source }, skills).map(({ message }) => message);
  };

  it('is complete', () => {
    expect(issuesOf(() => undefined)).toEqual([]);
  });

  it('every skill of the game has a look of its own: nobody falls back to the family unnoticed', () => {
    expect(Object.keys(real.skills).sort()).toEqual([...skills.keys()].sort());
    expect(Object.keys(real.families).sort()).toEqual([...SKILL_VFX].sort());
  });

  it('the clips of people belong to skills there are, and they are gone before their body is (R2.2)', async () => {
    const file = 'visuals/characters.yaml';
    const characters = await loadYamlFile(join(REAL_CONTENT, file), file);
    const balance = await loadYamlFile(join(REAL_CONTENT, 'balance.yaml'), 'balance.yaml');
    if (!characters.ok || !balance.ok) throw new Error('unreadable');
    const { people } = CharacterVisualsSchema.parse(characters.yaml.data);
    const unknown = Object.keys(people!.skills).filter((id) => !skills.has(id));
    expect(unknown).toEqual([]);
    const { flight } = people!;
    const { corpse_s } = BalanceSchema.parse(balance.yaml.data).spawn;
    expect(flight.tear_s + flight.run_s).toBeLessThan(corpse_s);
    expect(flight.scarf_lies_s).toBeLessThanOrEqual(corpse_s);
  });

  it('refuses names that lead nowhere and looks nobody plays', () => {
    expect(issuesOf((draft) => (draft.moments.hit = 'nothing'))).toContain('unknown look nothing');
    expect(issuesOf((draft) => (draft.families.frost.hit = 'nothing'))).toEqual([
      'unknown look nothing',
    ]);
    expect(issuesOf((draft) => (draft.skills['skill.gone'] = {}))).toEqual([
      'unknown skill skill.gone',
    ]);
    expect(issuesOf((draft) => (draft.looks.hit!.palette = 'pink'))).toEqual([
      'unknown palette pink',
    ]);
    expect(issuesOf((draft) => (draft.looks.spare = draft.looks.hit!))).toEqual([
      'no skill and no moment plays this look',
    ]);
  });

  it('refuses a look that would push the rest of a fight out of the pool', () => {
    expect(issuesOf((draft) => (draft.pool.motes = 64)).join('\n')).toMatch(
      /motes are over a quarter of the pool/,
    );
  });

  it('a moment without a look does not parse', () => {
    const { hit: _hit, ...moments } = real.moments;
    expect(EffectsVisualsSchema.safeParse({ ...real, moments }).success).toBe(false);
  });
});
