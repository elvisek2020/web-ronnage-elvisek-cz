/** Voices of the creatures (docs/assets.md „Zvuky tvorů“): recipes from the script, own recordings, and what the owner's page plays. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { AssetManifestSchema, CREATURE_KINDS } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { MANIFEST_FILE, RECIPES_DIR } from './paths';
import { CreatureScriptSchema, creatureRecipes, loadRecipes, PackRecipeSchema } from './recipes';

/** All 153 clips as the owner heard and approved them on 27 December 2026, „file sha256“ line by line. Another clip has to be heard first. */
const APPROVED = '209f87b84fe21d5d067a07e42c390f2cfe1259128bb2f0589401fbe251cc5537';

describe('creatures.yaml', () => {
  it('the clips are those the owner approved', async () => {
    // `assets:check` says that the files are those of the manifest.
    const { files } = AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
    const lines = Object.values(files)
      .filter(({ file }) => file.startsWith('audio/creatures/'))
      .map(({ file, sha256 }) => `${file} ${sha256}\n`)
      .sort();
    expect(lines).toHaveLength(153);
    expect(createHash('sha256').update(lines.join('')).digest('hex')).toBe(APPROVED);
  });

  it('every kind has its four moments, twice each at least, short, lazy and without the room for editors', async () => {
    const { recipes } = await loadRecipes(RECIPES_DIR);
    const clips = Object.entries(recipes.assets).filter(([id]) => id.startsWith('asset.mob_'));
    expect(clips.length).toBeGreaterThan(CREATURE_KINDS.length * 8);
    for (const kind of CREATURE_KINDS)
      for (const moment of ['notice', 'hurt', 'fall', 'calm'])
        expect(clips.map(([id]) => id)).toContain(`asset.mob_${kind}_${moment}_2`);
    for (const [id, { file, group, process }] of clips) {
      expect(group, id).toBe('lazy');
      expect(file).toBe(`audio/creatures/${id.slice('asset.mob_'.length)}.m4a`);
      // Not louder than the ordinary hit: sfx/hit_1.m4a has -19.4 LUFS and the volume of the voices is lower.
      expect(process, id).toMatchObject({ type: 'sound', lean: true, lufs: -20, peak_db: -1.5 });
    }
  });

  it('a clip with a piece of an own recording is own work, one from the packs alone belongs to its first pack', () => {
    const pack = { title: 'a', author: 'a', url: 'https://a.cz', license_quote: 'a' };
    const rest = { ...pack, downloaded: '2026-12-26', evidence: 'a' };
    const packs = {
      free: PackRecipeSchema.parse({ ...rest, license: 'CC0-1.0', vendor: 'a.zip' }),
      own: PackRecipeSchema.parse({
        ...rest,
        ...{ license: 'LicenseRef-RonnAge-NC', own: true, recordings: 'audio/own' },
      }),
    };
    const script = (...sources: string[]) =>
      CreatureScriptSchema.parse({
        lufs: -20,
        kinds: { wolf: { hurt: [sources.map((source) => ({ source }))] } },
      });
    const packOf = (...sources: string[]) =>
      creatureRecipes(script(...sources), packs)['asset.mob_wolf_hurt_1']!.pack;
    expect(packOf('free:a.ogg', 'own:b.wav')).toBe('own');
    expect(packOf('free:a.ogg')).toBe('free');
    expect(() => packOf('nobody:a.ogg')).toThrow('wolf_hurt_1: unknown pack');
    const wrong = { ...rest, license: 'CC0-1.0', vendor: 'a.zip', recordings: 'audio/own' };
    expect(PackRecipeSchema.safeParse(wrong).success).toBe(false);
  });
});
