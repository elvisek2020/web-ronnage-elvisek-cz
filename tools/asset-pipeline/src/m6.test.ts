/** M6: recipe option `palette` and the art every person and item of the content needs. */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Document } from '@gltf-transform/core';
import { ITEMS_WITHOUT_ART, PEOPLE_WITHOUT_ART } from '@ronnage/content-build';
import { AssetManifestSchema } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { MANIFEST_FILE, REPO_ROOT } from './paths';
import { repaint } from './processors';

describe('repaint', () => {
  it('moves every vertex to the nearest tone and keeps its lightness', () => {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const colors = doc
      .createAccessor()
      .setType('VEC4')
      .setBuffer(buffer)
      // A green, the same green at half the light, a red.
      .setArray(new Float32Array([0, 0.4, 0, 1, 0, 0.2, 0, 1, 0.5, 0, 0, 1]));
    doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('COLOR_0', colors));
    repaint(doc, [
      { from: [0, 0.4, 0], to: [0, 0, 0.6] },
      { from: [0.5, 0, 0], to: [0.3, 0.3, 0.3] },
    ]);
    const at = (i: number) => (colors.getElement(i, []) as number[]).map((v) => +v.toFixed(3));
    expect([at(0), at(1), at(2)]).toEqual([
      [0, 0, 0.6, 1],
      [0, 0, 0.3, 1],
      [0.3, 0.3, 0.3, 1],
    ]);
  });
});

describe('art of the content', () => {
  it('has a portrait for every person and an icon for every item, outside the first entry', async () => {
    const manifest = AssetManifestSchema.parse(parse(await readFile(MANIFEST_FILE, 'utf8')));
    const files = new Map(Object.entries(manifest.files));
    const names = async (folder: string) =>
      (await readdir(join(REPO_ROOT, 'content', folder)))
        .filter((name) => name.endsWith('.yaml'))
        .map((name) => name.slice(0, -'.yaml'.length));
    const wanted = [
      ...(await names('npcs')).map((name) => `asset.portrait_${name}`),
      ...(await names('items')).map((name) => `asset.icon_item_${name}`),
    ];
    // P1, T2: these wait for theirs, by name, and show the sign of their role or kind; whoever gets one leaves the list.
    const waiting = [
      ...ITEMS_WITHOUT_ART.map((name) => `asset.icon_item_${name}`),
      ...PEOPLE_WITHOUT_ART.map((name) => `asset.portrait_${name}`),
    ].sort();
    expect(wanted.filter((id) => files.get(id)?.group !== 'lazy').sort()).toEqual(waiting);
  });
});
