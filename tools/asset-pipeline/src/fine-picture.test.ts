import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Document } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { finePicture, ownColour, placeUv, usedTexels } from './fine-picture';
import { createIO } from './gltf-io';
import { rawPixels, rgbaToPng } from './image';
import { PUBLIC_DIR } from './paths';
import { type FineRecipe, ProcessSchema } from './recipes';

const recipe = (over: object = {}): FineRecipe => {
  const process = ProcessSchema.parse({
    type: 'paint',
    source: 'a.png',
    fine: { px: 64, relief_px: 64, mean: 200, ...over },
  });
  if (process.type !== 'paint') throw new Error('schema');
  return process.fine;
};
const NECK = { from: [0.7, 0.1, 0.2, 0.2], to: [0.1, 0.7], scale: 0.5 };

/** Left half red, right half blue, 64 px. */
async function twoColours(): Promise<Uint8Array> {
  const rgba = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i += 1) {
    rgba.set(i % 64 < 32 ? [200, 60, 60, 255] : [60, 60, 200, 255], i * 4);
  }
  return rgbaToPng(rgba, 64, 64);
}

describe('placeUv', () => {
  it('stretches the kept corner over the picture and puts a patch beside it', () => {
    const fine = recipe({ crop: 0.5, patches: [NECK] });
    expect(placeUv([0.25, 0.5], fine)).toEqual([0.5, 1]);
    const [u, v] = placeUv([0.8, 0.3], fine);
    expect(u).toBeCloseTo(0.1 + 0.1);
    expect(v).toBeCloseTo(0.7 + 0.2);
  });

  it('refuses a UV without a place instead of showing another part of the skin', () => {
    expect(() => placeUv([0.8, 0.8], recipe({ crop: 0.5, patches: [NECK] }))).toThrow(/neither/);
  });
});

describe('finePicture', () => {
  it('lays the patch where its UVs look for it', async () => {
    const fine = recipe({ crop: 0.5, patches: [NECK], hue: 1, quality: 100 });
    const { colour, relief } = await finePicture(await twoColours(), null, null, fine);
    expect(relief).toBeNull();
    const { data } = await rawPixels(colour, 64, 64, [0, 0, 1, 1]);
    const at = (u: number, v: number) => {
      const i = (Math.floor(v * 64) * 64 + Math.floor(u * 64)) * 4;
      return [data[i]!, data[i + 2]!];
    };
    const [cornerRed, cornerBlue] = at(0.5, 0.3);
    const [neckRed, neckBlue] = at(...placeUv([0.8, 0.2], fine));
    expect(cornerRed).toBeGreaterThan(cornerBlue!);
    expect(neckBlue).toBeGreaterThan(neckRed!);
  });

  it('keeps what is redder than the rest and takes the colour of the whole away', () => {
    const data = new Uint8Array([180, 120, 90, 255, 220, 120, 90, 255]);
    ownColour(data, new Uint8Array([1, 1]), { hue: 0.7, contrast: 1, mean: 200 });
    // The mean is grey, the lips stay redder than that.
    expect(Math.abs(data[0]! - data[1]!)).toBeLessThan(25);
    expect(data[4]!).toBeGreaterThan(data[5]!);
    expect(data[4]!).toBeGreaterThan(data[0]!);
  });

  it('marks the texels of the triangles with a margin', () => {
    const doc = new Document();
    const prim = doc.createPrimitive().setAttribute(
      'TEXCOORD_0',
      doc
        .createAccessor()
        .setType('VEC2')
        .setArray(new Float32Array([0, 0, 0.2, 0, 0, 0.2])),
    );
    const used = usedTexels([prim], 128);
    expect(used[0]).toBe(1);
    expect(used[127 * 128 + 127]).toBe(0);
  });
});

describe('shipped heads', () => {
  const file = (name: string) => join(PUBLIC_DIR, 'game/characters', name);
  const read = (name: string) => createIO().read(file(name));

  // The first cut left the neck outside of the picture: it repeated, and the woman had a mouth on her nape.
  it
    .skipIf(!existsSync(file('body_sturdy.glb')))
    .each(['body_sturdy.glb', 'body_slender.glb', 'body_sturdy_lite.glb', 'body_slender_lite.glb'])(
    '%s: every point of the skin lies inside of its picture',
    async (name) => {
      const doc = await read(name);
      const at = [0, 0];
      let points = 0;
      for (const node of doc.getRoot().listNodes()) {
        if ((node.getExtras() as { role?: string }).role !== 'skin') continue;
        for (const prim of node.getMesh()?.listPrimitives() ?? []) {
          const uv = prim.getAttribute('TEXCOORD_0')!;
          for (let i = 0; i < uv.getCount(); i += 1) {
            uv.getElement(i, at);
            expect(Math.min(...at), name).toBeGreaterThanOrEqual(0);
            expect(Math.max(...at), name).toBeLessThanOrEqual(1);
            points += 1;
          }
        }
      }
      expect(points).toBeGreaterThan(200);
    },
  );

  it.skipIf(!existsSync(file('hair_long.glb')))(
    'haircuts carry no pictures of their own and name a paint that ships',
    async () => {
      for (const name of ['hair_short_sturdy', 'hair_short_slender', 'hair_parted', 'hair_long']) {
        const root = (await read(`${name}.glb`)).getRoot();
        expect(root.listTextures()).toHaveLength(0);
        const { paint } = root.listMaterials()[0]!.getExtras() as { paint: string };
        const lent = (await read(`${paint.slice('asset.'.length)}.glb`)).getRoot();
        expect(lent.listTextures()).toHaveLength(2);
        const uv = root.listMeshes()[0]!.listPrimitives()[0]!.getAttribute('TEXCOORD_0');
        expect(uv?.getCount(), name).toBeGreaterThan(0);
      }
    },
  );
});
