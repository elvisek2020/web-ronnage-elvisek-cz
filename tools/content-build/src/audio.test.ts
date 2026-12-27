import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AudioManifestSchema, parseContentBundle } from '@ronnage/content-schema';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAudio } from './audio';
import { checkContent, formatIssues } from './index';
import { loadYamlFile } from './yaml-file';

const REAL_CONTENT = resolve(import.meta.dirname, '../../../content');

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** Copy of the real content (without dist) in a temp dir. */
async function contentCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-audio-'));
  tempDirs.push(dir);
  await cp(REAL_CONTENT, dir, { recursive: true, filter: (src) => !src.includes('/dist') });
  return dir;
}

describe('content/audio.yaml (M4.4)', () => {
  it('compiles the real audio manifest into bundle.audio', async () => {
    const result = await checkContent(REAL_CONTENT);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect(result.bundle.audio?.music.title.file).toMatch(/^music\/.+/);
    expect(result.bundle.audio?.sfx.ui_click.bus).toBe('ui');
    expect(parseContentBundle(JSON.parse(JSON.stringify(result.bundle))).audio).toEqual(
      result.bundle.audio,
    );
  });

  it('omits the audio key when audio.yaml does not exist', async () => {
    const dir = await contentCopy();
    await rm(join(dir, 'audio.yaml'));
    const result = await checkContent(dir);
    if (!result.ok) throw new Error(formatIssues(result.issues));
    expect('audio' in result.bundle).toBe(false);
  });

  it('reports an invalid audio.yaml with file and line', async () => {
    const dir = await contentCopy();
    const source = `rules:
  crossfade_s: 2.5
  combat_linger_s: 8
  sfx_ref_distance_m: 6
  sfx_max_distance_m: 40
  max_voices_per_sfx: 4
  town_padding_m: 4
  town_fallback_radius_m: 30
music:
  title: { file: ../title.ogg, volume: 0.8 }
  lobby: { file: music/lobby.ogg, volume: 0.7 }
  town: { file: music/town.ogg, volume: 0.6 }
  field: { file: music/field.ogg, volume: 0.6 }
  combat: { file: music/combat.ogg, volume: 0.7 }
ambient:
  town: { file: ambient/town.ogg, volume: 0.5 }
  field: { file: ambient/field.ogg, volume: 0.5 }
sfx:
  hit: { files: [sfx/hit_1.ogg], volume: 0.8, bus: sfx }
  crit: { files: [sfx/crit.ogg], volume: 0.9, bus: sfx }
  miss: { files: [sfx/miss_1.ogg], volume: 0.6, bus: sfx }
  death: { files: [sfx/death.ogg], volume: 0.8, bus: sfx }
  player_death: { files: [sfx/player_death.ogg], volume: 1, bus: sfx }
  level_up: { files: [sfx/level_up.ogg], volume: 1, bus: sfx }
  ui_click: { files: [ui/click.ogg], volume: 0.7, bus: ui }
  ui_hover: { files: [ui/hover.ogg], volume: 0.4, bus: ui }
  menu_open: { files: [ui/menu_open.ogg], volume: 0.7, bus: ui }
  menu_close: { files: [ui/menu_close.ogg], volume: 0.7, bus: ui }
  coins: { files: [sfx/coins.ogg], volume: 0.8, bus: ui }
`;
    await writeFile(join(dir, 'audio.yaml'), source, 'utf8');
    const result = await checkContent(dir);
    if (result.ok) throw new Error('expected content check to fail');
    expect(result.issues).toEqual([
      expect.objectContaining({ file: 'audio.yaml', line: 10, path: 'music.title.file' }),
    ]);
  });

  it('reports a YAML syntax error in audio.yaml', async () => {
    const dir = await contentCopy();
    await writeFile(join(dir, 'audio.yaml'), 'rules: [unclosed\n', 'utf8');
    const result = await checkContent(dir);
    if (result.ok) throw new Error('expected content check to fail');
    expect(result.issues.every((issue) => issue.file === 'audio.yaml')).toBe(true);
    expect(result.issues[0]?.line).toEqual(expect.any(Number));
  });

  it('R2.1: every skill of a fight has its sounds, and a sound of a skill that is gone is refused', async () => {
    const loaded = await loadYamlFile(join(REAL_CONTENT, 'audio.yaml'), 'audio.yaml');
    if (!loaded.ok) throw new Error('audio.yaml');
    const value = AudioManifestSchema.parse(loaded.yaml.data);
    const skills = Object.keys(value.skills ?? {});
    expect(skills).toHaveLength(36 + 5 + 16); // P2 to P4: the Bdělí, Pan domácí twice, the stone
    // Nobody waits for them at the entry.
    for (const sounds of Object.values(value.skills ?? {}))
      for (const id of Object.values(sounds)) expect(value.sfx[id]?.late, id).toBe(true);
    const known = new Map(skills.slice(1).map((id) => [id, null]));
    expect(checkAudio({ value, source: loaded.yaml }, known).map(({ message }) => message)).toEqual(
      [`unknown skill ${skills[0]}`],
    );
  });
});
