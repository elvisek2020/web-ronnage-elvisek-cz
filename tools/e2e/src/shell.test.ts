import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { audioManifestPaths } from './shell';

describe('audioManifestPaths', () => {
  it('collects the file paths of loops and effects, skipping comments and duplicates', () => {
    const yaml = [
      '# Paths like music/example.ogg in a comment do not count.',
      'music:',
      '  title: { file: music/exploration.m4a, volume: 0.8 } # also music/nope.ogg',
      '  field: { file: music/exploration.m4a, volume: 0.6 }',
      'ambient:',
      '  field: { file: ambient/birds.ogg, volume: 0.5 }',
      'sfx:',
      '  hit: { files: [sfx/hit_1.ogg, sfx/hit_2.ogg], volume: 0.8, bus: sfx }',
      '  ui_click: { files: [ui/click.ogg], volume: 0.7, bus: ui }',
    ].join('\n');
    expect(audioManifestPaths(yaml)).toEqual([
      'music/exploration.m4a',
      'ambient/birds.ogg',
      'sfx/hit_1.ogg',
      'sfx/hit_2.ogg',
      'ui/click.ogg',
    ]);
  });

  it('finds every shipped file of content/audio.yaml', () => {
    const file = fileURLToPath(new URL('../../../content/audio.yaml', import.meta.url));
    const paths = audioManifestPaths(readFileSync(file, 'utf8'));
    expect(paths).toContain('music/exploration.m4a');
    expect(paths).toContain('ambient/birds.m4a');
    for (const path of paths) {
      // Safari drops the beginning of a short Ogg Vorbis or does not decode it at all (docs/assets.md).
      expect(path).toMatch(/\.m4a$/);
      const asset = new URL(`../../../apps/client/public/audio/${path}`, import.meta.url);
      expect(statSync(asset, { throwIfNoEntry: false })?.size ?? 0, path).toBeGreaterThan(0);
    }
  });
});
