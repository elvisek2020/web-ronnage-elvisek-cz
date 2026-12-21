import { describe, expect, it } from 'vitest';
import { isJunkEntry, safeEntryPath } from './archive';
import { createIO, parseGlb } from './gltf-io';
import { hexToLinear } from './gltf-ops';
import { rgbaToPng } from './image';
import { parseEvidence } from './manifest';
import { processStatic, processTexture } from './processors';
import { ProcessSchema, recipeSources, splitSource } from './recipes';
import { dominantJoints, keepTrianglesByJoints } from './skin-filter';
import { boxGltf, memorySource, skinnedStrip } from './test-fixtures';

describe('archive paths', () => {
  it('rejects paths that escape the scratch dir', () => {
    expect(safeEntryPath('pack/models/a.gltf')).toBe('pack/models/a.gltf');
    expect(safeEntryPath('pack/./a.gltf')).toBe('pack/a.gltf');
    expect(safeEntryPath('../evil.sh')).toBeNull();
    expect(safeEntryPath('pack/../../evil')).toBeNull();
    expect(safeEntryPath('/etc/passwd')).toBeNull();
    expect(safeEntryPath('C:/x')).toBeNull();
    expect(safeEntryPath('a\\b')).toBeNull();
  });

  it('skips OS junk entries', () => {
    expect(isJunkEntry('__MACOSX/pack/._a.png')).toBe(true);
    expect(isJunkEntry('pack/.DS_Store')).toBe(true);
    expect(isJunkEntry('pack/desktop.ini')).toBe(true);
    expect(isJunkEntry('pack/Website.url')).toBe(true);
    expect(isJunkEntry('pack/models/a.gltf')).toBe(false);
  });
});

describe('evidence parsing', () => {
  it('reads sha256 lines with and without a byte suffix', () => {
    const text = [
      'Page URL: https://example.org',
      `sha256: ${'a'.repeat(64)}  pack.zip`,
      `sha256: ${'b'.repeat(64)}  1yJXdB/Wolf.gltf  bytes: 3175890`,
      `sha256: ${'c'.repeat(64)}  Cinzel[wght].ttf`,
    ].join('\n');
    expect(parseEvidence(text)).toEqual([
      { sha256: 'a'.repeat(64), file: 'pack.zip' },
      { sha256: 'b'.repeat(64), file: '1yJXdB/Wolf.gltf' },
      { sha256: 'c'.repeat(64), file: 'Cinzel[wght].ttf' },
    ]);
  });
});

describe('recipes', () => {
  it('lists sources of other packs with a pack prefix', () => {
    const process = ProcessSchema.parse({
      type: 'part',
      source: 'Outfits/Male_Peasant.gltf',
      role: 'outfit',
      texture: { px: 512 },
      body_skin: {
        pack: 'quaternius_base_characters',
        source: 'Body.gltf',
        skin_texture: 'Skin.png',
        keep_joints: ['hand_l'],
        skin: { px: 256 },
      },
    });
    const sources = recipeSources(process);
    expect(sources).toEqual([
      'Outfits/Male_Peasant.gltf',
      'quaternius_base_characters:Body.gltf',
      'quaternius_base_characters:Skin.png',
    ]);
    expect(splitSource(sources[1] ?? '', 'own_pack')).toEqual({
      pack: 'quaternius_base_characters',
      path: 'Body.gltf',
    });
    expect(splitSource('Folder: with colon/a.gltf', 'own_pack')).toEqual({
      pack: 'own_pack',
      path: 'Folder: with colon/a.gltf',
    });
  });

  it('converts sRGB hex colours to linear factors', () => {
    expect(hexToLinear('#ffffff')).toEqual([1, 1, 1]);
    expect(hexToLinear('#000000')).toEqual([0, 0, 0]);
    expect(hexToLinear('#808080')[0]).toBeCloseTo(0.2159, 3);
  });
});

describe('head/hand extraction by joint weights', () => {
  it('keeps triangles touching a vertex dominated by a kept joint', () => {
    const doc = skinnedStrip();
    const node = doc
      .getRoot()
      .listNodes()
      .find((n) => n.getMesh());
    const prim = node?.getMesh()?.listPrimitives()[0];
    const skin = node?.getSkin();
    if (!prim || !skin) throw new Error('fixture');
    expect(dominantJoints(prim, skin)).toEqual([
      'lower',
      'lower',
      'lower',
      'lower',
      'lower',
      'lower',
      'upper',
      'upper',
    ]);
    // Only the top quad touches the `upper` vertices (rows 3).
    expect(keepTrianglesByJoints(prim, skin, new Set(['upper']))).toBe(2);
    expect(prim.getAttribute('POSITION')?.getCount()).toBe(4);
  });

  it('can additionally require a minimum height', () => {
    const doc = skinnedStrip();
    const node = doc
      .getRoot()
      .listNodes()
      .find((n) => n.getMesh());
    const prim = node?.getMesh()?.listPrimitives()[0];
    const skin = node?.getSkin();
    if (!prim || !skin) throw new Error('fixture');
    expect(keepTrianglesByJoints(prim, skin, new Set(['lower']), 1)).toBe(4);
  });
});

describe('processors are deterministic', () => {
  it('static model: same input → identical GLB bytes, quantised, origin at the base', async () => {
    const source = memorySource({ 'box.gltf': await boxGltf() });
    const process = ProcessSchema.parse({
      type: 'static',
      source: 'box.gltf',
      origin: { x: 'center', y: 'min', z: 'center' },
      height_m: 1.5,
      role: 'gear',
      vertex_colors: true,
    });
    if (process.type !== 'static') throw new Error('schema');
    const a = await processStatic(source, process);
    const b = await processStatic(source, process);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    const { json } = parseGlb(a.bytes) as {
      json: {
        asset: { generator: string };
        extensionsUsed?: string[];
        nodes: { extras?: { role?: string } }[];
      };
    };
    expect(json.asset.generator).toBe('RonnAge asset-pipeline');
    expect(json.extensionsUsed).toContain('KHR_mesh_quantization');
    expect(json.nodes.some((n) => n.extras?.role === 'gear')).toBe(true);
    const doc = await createIO().readBinary(a.bytes);
    const { getBounds } = await import('@gltf-transform/functions');
    const scene = doc.getRoot().listScenes()[0];
    if (!scene) throw new Error('scene');
    const bounds = getBounds(scene);
    expect(bounds.min[1]).toBeCloseTo(0, 2);
    expect(bounds.max[1]).toBeCloseTo(1.5, 2);
    expect(bounds.min[0] + bounds.max[0]).toBeCloseTo(0, 2);
  });

  it('texture: PNG → WebP, resized, identical bytes on a second run', async () => {
    const size = 64;
    const rgba = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      rgba.set([(i * 7) % 256, (i * 3) % 256, 120, 255], i * 4);
    }
    const png = await rgbaToPng(rgba, size, size);
    const source = memorySource({ 'tex.png': png });
    const process = ProcessSchema.parse({ type: 'texture', source: 'tex.png', image: { px: 32 } });
    if (process.type !== 'texture') throw new Error('schema');
    const a = await processTexture(source, process);
    const b = await processTexture(source, process);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(Buffer.from(a.bytes.subarray(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(a.bytes.subarray(8, 12)).toString('ascii')).toBe('WEBP');
  });
});
