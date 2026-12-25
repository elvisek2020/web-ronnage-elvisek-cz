import { describe, expect, it } from 'vitest';
import {
  AMBIENT_IDS,
  AudioFilePath,
  AudioManifestSchema,
  MUSIC_CONTEXTS,
  SFX_IDS,
  type AudioManifest,
} from './index';

const loop = (file: string) => ({ file, volume: 0.5 });

const validManifest = (): AudioManifest => ({
  rules: {
    crossfade_s: 2.5,
    combat_linger_s: 8,
    sfx_ref_distance_m: 6,
    sfx_max_distance_m: 40,
    max_voices_per_sfx: 4,
    town_padding_m: 4,
    town_fallback_radius_m: 30,
    late_load_s: 6,
  },
  music: Object.fromEntries(
    MUSIC_CONTEXTS.map((id) => [id, loop(`music/${id}.ogg`)]),
  ) as AudioManifest['music'],
  ambient: Object.fromEntries(
    AMBIENT_IDS.map((id) => [id, loop(`ambient/${id}.ogg`)]),
  ) as AudioManifest['ambient'],
  sfx: Object.fromEntries(
    SFX_IDS.map((id) => [
      id,
      { files: [`sfx/${id}.ogg`], volume: 0.8, bus: id.startsWith('ui_') ? 'ui' : 'sfx' },
    ]),
  ) as AudioManifest['sfx'],
});

function issuesOf(manifest: unknown): string[] {
  const parsed = AudioManifestSchema.safeParse(manifest);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
}

describe('AudioFilePath', () => {
  it('accepts relative lower-case paths with a known extension', () => {
    for (const path of [
      'music/title.ogg',
      'sfx/hit_1.opus',
      'ui/menu-open.mp3',
      'a.m4a',
      'deep/er/x.wav',
      'v.webm',
    ]) {
      expect(AudioFilePath.safeParse(path).success, path).toBe(true);
    }
  });

  it('rejects traversal, absolute, upper-case and unknown formats', () => {
    for (const path of [
      '../a.ogg',
      'music/../a.ogg',
      '/a.ogg',
      'Music/A.OGG',
      'music/title.OGG',
      'a.flac',
      'music/',
      'music/title',
      'music//title.ogg',
      'music/ti tle.ogg',
      'https://example.test/a.ogg',
    ]) {
      expect(AudioFilePath.safeParse(path).success, path).toBe(false);
    }
  });
});

describe('AudioManifestSchema', () => {
  it('accepts a complete manifest', () => {
    expect(issuesOf(validManifest())).toEqual([]);
  });

  it('rejects bad file paths inside the manifest', () => {
    const manifest = validManifest();
    manifest.music.title.file = '../a.ogg';
    manifest.sfx.hit.files = ['sfx/hit.ogg', '/a.ogg'];
    expect(issuesOf(manifest)).toEqual(['music.title.file', 'sfx.hit.files.1']);
  });

  it('requires every music context, ambient and sfx id and nothing else', () => {
    const { lobby: _lobby, ...music } = validManifest().music;
    expect(issuesOf({ ...validManifest(), music })).toEqual(['music.lobby']);
    const { menu_close: _menuClose, ...sfx } = validManifest().sfx;
    expect(issuesOf({ ...validManifest(), sfx })).toEqual(['sfx.menu_close']);
    expect(
      issuesOf({
        ...validManifest(),
        ambient: { ...validManifest().ambient, cave: loop('a.ogg') },
      }),
    ).toEqual(['ambient']);
  });

  it('requires sfx_max_distance_m above sfx_ref_distance_m', () => {
    const manifest = validManifest();
    manifest.rules.sfx_max_distance_m = manifest.rules.sfx_ref_distance_m;
    expect(issuesOf(manifest)).toEqual(['rules.sfx_max_distance_m']);
  });

  it('bounds volumes, variants, voices and the bus', () => {
    const manifest = validManifest();
    manifest.music.town.volume = 1.5;
    manifest.sfx.miss.files = [];
    manifest.rules.max_voices_per_sfx = 0;
    (manifest.sfx.crit as { bus: string }).bus = 'music';
    expect(issuesOf(manifest).sort()).toEqual(
      ['music.town.volume', 'rules.max_voices_per_sfx', 'sfx.crit.bus', 'sfx.miss.files'].sort(),
    );
    const many = validManifest();
    many.sfx.hit.files = Array.from({ length: 9 }, (_, i) => `sfx/hit_${i}.ogg`);
    expect(issuesOf(many)).toEqual(['sfx.hit.files']);
  });

  it('R2.1: sounds of skills name sounds that are there', () => {
    const { sweep: _sweep, ...sfx } = validManifest().sfx;
    const skills = { 'skill.a': { hit: 'hit', land: 'sweep' } };
    const manifest = { ...validManifest(), skills };
    expect(issuesOf(manifest)).toEqual([]);
    expect(issuesOf({ ...manifest, sfx })).toEqual(['skills.skill.a.land']);
    expect(issuesOf({ ...manifest, skills: { 'skill.a': { hit: 'boom' } } })).toEqual([
      'skills.skill.a.hit',
    ]);
  });
});
