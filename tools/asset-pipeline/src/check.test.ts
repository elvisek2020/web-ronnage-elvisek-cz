import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type AssetManifest,
  type AssetPack,
  AssetPackSchema,
  OWN_WORK_LICENSE,
} from '@ronnage/content-schema';
import { stringify } from 'yaml';
import { checkAssets, glbNodesWithoutRole } from './check';
import { writeGlb } from './gltf-io';
import { manifestYaml, renderCredits, sha256 } from './manifest';
import { skinnedStrip } from './test-fixtures';

const SHA_ARCHIVE = 'e'.repeat(64);
const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function put(root: string, path: string, data: Uint8Array | string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), data);
}

interface Repo {
  root: string;
  manifest: AssetManifest;
  glb: Uint8Array;
  audio: Uint8Array;
}

/** A consistent temp repo: one skinned GLB with roles, one audio file, evidence, credits. */
async function repo(): Promise<Repo> {
  const root = await mkdtemp(join(tmpdir(), 'ronnage-assets-check-'));
  tempDirs.push(root);
  const glb = await writeGlb(skinnedStrip('outfit'));
  const audio = new TextEncoder().encode('OggS-fake-audio');
  const manifest: AssetManifest = {
    budget: { total_bytes: 1_000_000, first_entry_bytes: 500_000 },
    packs: {
      demo_pack: {
        title: 'Demo Pack',
        author: 'Someone',
        url: 'https://example.org/demo',
        license: 'CC0-1.0',
        license_quote: 'CC0',
        downloaded: '2026-12-21',
        archives: [{ file: 'demo.zip', sha256: SHA_ARCHIVE }],
        evidence: 'licenses/demo.txt',
      },
    },
    files: {
      'asset.demo_outfit': {
        file: 'game/characters/demo.glb',
        kind: 'model',
        pack: 'demo_pack',
        sources: ['demo.gltf'],
        sha256: sha256(glb),
        bytes: glb.byteLength,
        max_bytes: 100_000,
        group: 'lobby',
      },
      'asset.demo_sound': {
        file: 'audio/sfx/demo.ogg',
        kind: 'audio',
        pack: 'demo_pack',
        sources: ['demo.ogg'],
        sha256: sha256(audio),
        bytes: audio.byteLength,
        max_bytes: 1000,
        group: 'lazy',
        notes: 'unchanged',
      },
    },
  };
  await put(root, 'content/assets.yaml', manifestYaml(manifest));
  await put(root, 'content/licenses/demo.txt', `sha256: ${SHA_ARCHIVE}  demo.zip\n`);
  await put(root, 'apps/client/public/game/characters/demo.glb', glb);
  await put(root, 'apps/client/public/audio/sfx/demo.ogg', audio);
  await put(root, 'apps/client/public/audio/CREDITS.md', 'pointer doc, not an asset\n');
  await put(root, 'apps/client/public/CREDITS.md', renderCredits(manifest));
  return { root, manifest, glb, audio };
}

async function rewriteManifest(r: Repo, change: (m: AssetManifest) => void): Promise<void> {
  change(r.manifest);
  await put(r.root, 'content/assets.yaml', manifestYaml(r.manifest));
  await put(r.root, 'apps/client/public/CREDITS.md', renderCredits(r.manifest));
}

const messages = async (root: string, allowPlanned?: boolean) =>
  (
    await checkAssets({ repoRoot: root, ...(allowPlanned !== undefined ? { allowPlanned } : {}) })
  ).map((i) => `${i.file}: ${i.message}`);

describe('checkAssets (pnpm assets:check)', () => {
  it('passes on a consistent repo (doc files in shipped folders are ignored)', async () => {
    const r = await repo();
    expect(await messages(r.root)).toEqual([]);
  });

  it('fails on planned entries unless allowPlanned (a finished milestone has none)', async () => {
    const r = await repo();
    await rewriteManifest(r, (m) => {
      m.files['asset.demo_future'] = {
        file: 'game/characters/future.glb',
        kind: 'model',
        pack: 'demo_pack',
        sources: ['future.gltf'],
        sha256: '0'.repeat(64),
        bytes: 0,
        max_bytes: 100_000,
        group: 'lazy',
        planned: true,
      };
    });
    expect(await messages(r.root)).toEqual([
      'content/assets.yaml: asset.demo_future: planned entry without a file (a finished milestone has none; run pnpm assets:build, or pass --allow-planned while writers work in parallel)',
    ]);
    expect(await messages(r.root, true)).toEqual([]);
  });

  it('reports orphans and missing files', async () => {
    const r = await repo();
    await put(r.root, 'apps/client/public/game/stray.webp', 'x');
    await rm(join(r.root, 'apps/client/public/audio/sfx/demo.ogg'));
    expect(await messages(r.root)).toEqual([
      'apps/client/public/game/stray.webp: file has no manifest entry',
      'apps/client/public/audio/sfx/demo.ogg: asset.demo_sound: file is missing',
    ]);
  });

  it('reports size and sha256 mismatches and files over max_bytes', async () => {
    const r = await repo();
    await put(r.root, 'apps/client/public/audio/sfx/demo.ogg', 'OggS-other-audio-longer');
    await rewriteManifest(r, (m) => {
      m.files['asset.demo_outfit']!.max_bytes = 10;
    });
    expect(await messages(r.root)).toEqual([
      `apps/client/public/game/characters/demo.glb: asset.demo_outfit: ${r.glb.byteLength} B exceeds max_bytes 10`,
      `apps/client/public/audio/sfx/demo.ogg: asset.demo_sound: size 23 B, manifest says ${r.audio.byteLength} B`,
      'apps/client/public/audio/sfx/demo.ogg: asset.demo_sound: sha256 differs from the manifest',
    ]);
  });

  it('reports totals over budget', async () => {
    const r = await repo();
    await rewriteManifest(r, (m) => {
      m.budget.total_bytes = 100;
      m.budget.first_entry_bytes = 50;
    });
    const total = r.glb.byteLength + r.audio.byteLength;
    expect(await messages(r.root)).toEqual([
      `content/assets.yaml: shipped files total ${total} B, budget 100 B`,
      `content/assets.yaml: first entry (lobby + world) ${r.glb.byteLength} B, budget 50 B`,
    ]);
  });

  it('reports missing evidence and evidence without the archive sha256', async () => {
    const r = await repo();
    await put(r.root, 'content/licenses/demo.txt', 'no hash\n');
    expect(await messages(r.root)).toEqual([
      'content/licenses/demo.txt: demo_pack: evidence lacks the sha256 of demo.zip',
    ]);
    await rm(join(r.root, 'content/licenses/demo.txt'));
    expect(await messages(r.root)).toEqual([
      'content/licenses/demo.txt: demo_pack: evidence copy is missing',
    ]);
  });

  it('reports stale or missing credits', async () => {
    const r = await repo();
    await put(r.root, 'apps/client/public/CREDITS.md', 'old\n');
    expect(await messages(r.root)).toEqual([
      'apps/client/public/CREDITS.md: credits file is out of date (run pnpm assets:credits)',
    ]);
    await rm(join(r.root, 'apps/client/public/CREDITS.md'));
    expect(await messages(r.root)).toEqual([
      'apps/client/public/CREDITS.md: credits file is missing (run pnpm assets:credits)',
    ]);
  });

  it('reports skinned meshes without extras.role', async () => {
    const r = await repo();
    const glb = await writeGlb(skinnedStrip());
    expect(glbNodesWithoutRole(glb)).toEqual(['strip']);
    await put(r.root, 'apps/client/public/game/characters/demo.glb', glb);
    await rewriteManifest(r, (m) => {
      m.files['asset.demo_outfit']!.sha256 = sha256(glb);
      m.files['asset.demo_outfit']!.bytes = glb.byteLength;
    });
    expect(await messages(r.root)).toEqual([
      'apps/client/public/game/characters/demo.glb: asset.demo_outfit: skinned mesh nodes without extras.role: strip',
    ]);
  });

  it('reports an unreadable manifest', async () => {
    const r = await repo();
    await put(r.root, 'content/assets.yaml', stringify({ budget: {} }));
    const out = await messages(r.root);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^content\/assets\.yaml: cannot read the manifest/);
  });
});

describe('renderCredits', () => {
  it('is deterministic and lists every pack, file and note', async () => {
    const r = await repo();
    const text = renderCredits(r.manifest);
    expect(renderCredits(structuredClone(r.manifest))).toBe(text);
    expect(text).toContain('### Demo Pack – Someone');
    expect(text).toContain('- Zdroj: <https://example.org/demo>');
    expect(text).toContain('`audio/sfx/demo.ogg` (zvuk) – unchanged');
    expect(text).toContain('`game/characters/demo.glb` (model)');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('adds an OFL section with the licence texts', async () => {
    const r = await repo();
    r.manifest.packs.font_pack = { ...r.manifest.packs.demo_pack!, license: 'OFL-1.1' };
    r.manifest.files['asset.font_license'] = {
      ...r.manifest.files['asset.demo_sound']!,
      file: 'fonts/ofl-demo.txt',
      kind: 'license_text',
      pack: 'font_pack',
    };
    const text = renderCredits(r.manifest);
    expect(text).toContain('## SIL Open Font License 1.1');
    expect(text).toContain('## Licenční texty');
    expect(text).toContain('- `fonts/ofl-demo.txt`');
    expect(text.indexOf('## CC0 1.0 Universal')).toBeLessThan(text.indexOf('## SIL Open Font'));
  });

  it('keeps the own work of the project under its own reserved licence', async () => {
    const r = await repo();
    const pack: AssetPack = { ...r.manifest.packs.demo_pack!, license: OWN_WORK_LICENSE };
    expect(AssetPackSchema.safeParse(pack).success).toBe(false);
    expect(AssetPackSchema.safeParse({ ...pack, own: true }).success).toBe(true);
    r.manifest.packs.demo_pack = { ...pack, own: true };
    const text = renderCredits(r.manifest);
    expect(text).toContain('## Vlastní díla projektu RonnAge (všechna práva vyhrazena)');
    expect(text).not.toContain('## CC0 1.0 Universal');
  });
});
