import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIRST_ENTRY_GROUPS, parseManifest, servedPath } from './manifest';

const SAMPLE = `# comment
budget:
  total_bytes: 40000000
  first_entry_bytes: 5000000
packs:
  some_pack:
    title: Pack
    archives:
      - file: pack.zip
        sha256: ${'a'.repeat(64)}
files:
  asset.one:
    file: game/town/one.glb
    kind: model
    pack: some_pack
    sources:
      - a.gltf
    sha256: ${'b'.repeat(64)}
    bytes: 1200
    max_bytes: 5000
    group: world
    notes: 'a note: with colon'
  asset.two:
    file: 'game/terrain/two.webp'
    kind: texture
    sha256: ${'0'.repeat(64)}
    bytes: 0
    group: detail
    planned: true
`;

describe('parseManifest', () => {
  it('reads the budget and every files entry (not the pack archives)', () => {
    const manifest = parseManifest(SAMPLE);
    expect(manifest.totalBudget).toBe(40_000_000);
    expect(manifest.firstEntryBudget).toBe(5_000_000);
    expect(manifest.files).toEqual([
      {
        id: 'asset.one',
        file: 'game/town/one.glb',
        sha256: 'b'.repeat(64),
        bytes: 1200,
        group: 'world',
        planned: false,
      },
      {
        id: 'asset.two',
        file: 'game/terrain/two.webp',
        sha256: '0'.repeat(64),
        bytes: 0,
        group: 'detail',
        planned: true,
      },
    ]);
  });

  it('builds the served URL like the client (8-character sha query)', () => {
    const [file] = parseManifest(SAMPLE).files;
    expect(file && servedPath(file)).toBe(`/game/town/one.glb?v=${'b'.repeat(8)}`);
  });

  it('parses the real manifest: no planned entry, budgets hold', () => {
    const yaml = readFileSync(
      fileURLToPath(new URL('../../../content/assets.yaml', import.meta.url)),
      'utf8',
    );
    const manifest = parseManifest(yaml);
    expect(manifest.files.length).toBeGreaterThan(50);
    expect(manifest.files.filter((file) => file.planned)).toEqual([]);
    for (const file of manifest.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.bytes).toBeGreaterThan(0);
    }
    const total = manifest.files.reduce((sum, file) => sum + file.bytes, 0);
    const first = manifest.files
      .filter((file) => FIRST_ENTRY_GROUPS.includes(file.group))
      .reduce((sum, file) => sum + file.bytes, 0);
    expect(total).toBeLessThanOrEqual(manifest.totalBudget ?? 0);
    expect(first).toBeLessThanOrEqual(manifest.firstEntryBudget ?? 0);
  });
});
