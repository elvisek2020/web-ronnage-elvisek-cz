import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { LoadedModel } from '../../assets/asset-registry';
import { resolveLook, lookModelKey } from '../appearance-render';
import type { Piece } from './piece';
import { piecesFor, pieceStoreOf } from './piece-store';
import { piecesOf, type WornItems } from './pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './shipped-fixture';
import { coverOf, loadWorn, partsBeside, peekWorn } from './worn-parts';

const WARDEN = 'class.warden';
const MAGE = 'class.rune_mage';
const familyItem = (look: string) => ({ itemId: `item.${look}_x`, look });
/** Width of the highest centimetre of the left half of a piece (m). */
function widthAtTop(piece: Piece, body: LoadedModel): number {
  const toBody = body.scene.getObjectByName(piece.joints[0]!)!.matrixWorld.clone();
  toBody.multiply(piece.inverses[0]!);
  const position = piece.geometry.getAttribute('position');
  const top = topOf(piece, body) - 0.01;
  const xs = [...new Set(Array.from(piece.geometry.index!.array))]
    .map((i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(toBody))
    .filter(({ x, y }) => x > 0 && y > top)
    .map(({ x }) => x);
  return Math.max(...xs) - Math.min(...xs);
}

/** Highest point of a piece on a body in its rest pose (m). */
function topOf(piece: Piece, body: LoadedModel): number {
  const toBody = body.scene.getObjectByName(piece.joints[0]!)!.matrixWorld.clone();
  toBody.multiply(piece.inverses[0]!);
  const position = piece.geometry.getAttribute('position');
  const vertices = new Set(Array.from(piece.geometry.index!.array));
  return Math.max(
    ...[...vertices].map(
      (i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(toBody).y,
    ),
  );
}

describe('partsBeside', () => {
  const look = { hair: ['asset.hair_long'], beard: ['asset.beard_full'] };
  const parts = ['asset.hair_long', 'asset.beard_full', 'asset.earring'];
  const ids = (hair: Piece['hair'], beard = true) => partsBeside(look, parts, { hair, beard });

  it('keeps, cuts or takes away the hair and the beard, nothing else', () => {
    expect(partsBeside(look, parts, null)).toEqual(parts);
    expect(ids('whole')).toEqual(parts);
    expect(ids('hood')).toEqual(['asset.hair_long_hood', 'asset.beard_full', 'asset.earring']);
    expect(ids('cap', false)).toEqual(['asset.hair_long_cap', 'asset.earring']);
    expect(ids('none', false)).toEqual(['asset.earring']);
  });

  it('names the haircut that lends its material to a cut', () => {
    expect(partsBeside(look, ['asset.hair_long'], { hair: 'cap', beard: true })).toEqual([
      'asset.hair_long_cap',
    ]);
  });
});

describe.skipIf(!hasContent)('the shipped sets', () => {
  const { render } = hasContent ? shippedCatalogs() : { render: null as never };
  const lookOf = (classId: string, items: WornItems, appearance = {}) =>
    resolveLook(
      render,
      classId,
      '#888888',
      { body: 'sturdy', hair: 'long', beard: 'full', ...appearance },
      { weapon: null, offhand: null },
      piecesOf(render.visuals.wardrobe, classId, items),
    );

  it('mixes any head with any chest: hair, beard and covered legs follow the pieces', async () => {
    const registry = shippedRegistry(render);
    const body = registry.model('asset.body_sturdy');
    // As approved: what a family does to the hair, which helmets hide the beard, how low a robe goes.
    const hair: Record<string, Record<string, string>> = {
      [WARDEN]: { plain: 'cap', hide: 'hood', glade: 'hood' },
      [MAGE]: {},
    };
    const closed = ['highland', 'ashen', 'beacon'];
    const robes: Record<string, number> = {
      glade: 0.24,
      lakeside: 0.23,
      ridge: 0.24,
      highland: 0.24,
      ashen: 0.26,
      beacon: 0.23,
      keeper: 0.23,
    };
    // In the build of the body the shins are a little longer, and the robe goes with them.
    const { field } = (await registry.fit!('sturdy'))!;
    let mixes = 0;
    for (const classId of [WARDEN, MAGE] as const) {
      const families = Object.keys(render.visuals.wardrobe!.classes[classId]!.families);
      for (const head of families.filter(
        (name) => !['ringmail', 'rune', 'workday'].includes(name),
      )) {
        for (const chest of families) {
          const items = { head: familyItem(head), chest: familyItem(chest) };
          const look = lookOf(classId, items);
          const { pieces, parts } = await loadWorn(look.worn!, look.parts, registry, body);
          const name = `${classId} ${head} ${chest}`;
          expect(pieces.map(({ piece }) => piece.slot).join(), name).toBe(
            'head,chest,legs,hands,feet',
          );
          const rule = classId === MAGE ? 'hood' : (hair[WARDEN]![head] ?? 'none');
          const beard = classId === MAGE || !closed.includes(head);
          expect(parts.map(({ assetId }) => assetId).sort(), name).toEqual(
            [
              ...(beard ? ['asset.beard_full'] : []),
              ...(rule === 'none' ? [] : [`asset.hair_long_${rule}`]),
            ].sort(),
          );
          const cover = classId === MAGE && robes[chest] ? field.height(robes[chest]) : null;
          expect(coverOf(pieces), name).toBe(cover);
          const legs = topOf(pieces[2]!.piece, await body);
          if (cover === null) expect(legs, name).toBeGreaterThan(0.6);
          else {
            expect(legs, name).toBeLessThan(cover + 0.03);
            // The cut end is drawn together: a heel that swings up shows no hollow tube.
            expect(widthAtTop(pieces[4]!.piece, await body), name).toBeLessThan(0.05);
          }
          expect(topOf(pieces[4]!.piece, await body), name).toBeLessThan((cover ?? 0.6) + 0.03);
          mixes += 1;
        }
      }
    }
    expect(mixes).toBe(10 * 12 + 10 * 11);
  });

  it('takes the hood off the back of whoever has another one on the head, nothing else', async () => {
    const registry = shippedRegistry(render);
    const body = registry.model('asset.body_sturdy');
    const chestOf = async (items: WornItems) => {
      const look = lookOf(MAGE, items);
      const { pieces } = await loadWorn(look.worn!, look.parts, registry, body);
      const again = peekWorn(look.worn!, look.parts, registry, await body)!;
      const [one, two] = [pieces, again.pieces].map(
        (list) => list.find(({ piece }) => piece.slot === 'chest')!.piece,
      );
      expect(two).toBe(one);
      return one!;
    };
    const bare = await chestOf({});
    const hooded = await chestOf({ head: familyItem('ashen') });
    const capped = await chestOf({ head: { itemId: 'item.leather_cap', look: 'plain' } });
    expect(bare.unhooded).toBe(hooded);
    expect(capped).toBe(bare);
    const triangles = (piece: Piece) => piece.geometry.index!.count / 3;
    expect(triangles(bare) - triangles(hooded)).toBeGreaterThan(60);
    expect(triangles(bare) - triangles(hooded)).toBeLessThan(300);
    expect(hooded.geometry.getAttribute('position')).toBeDefined();
    // Only the tunic of the first clothes has one.
    expect((await chestOf({ chest: familyItem('ridge') })).unhooded).toBeNull();
  });

  it('has both cuts of every haircut for every body', () => {
    const styles = render.appearance.options.hair!.map(({ id }) => id);
    for (const body of ['sturdy', 'slender']) {
      for (const style of styles) {
        const look = lookOf(WARDEN, {}, { body, hair: style });
        for (const rule of ['hood', 'cap'] as const) {
          for (const id of partsBeside(look.worn!, look.parts, { hair: rule, beard: false })) {
            expect(render.assets[id]?.group, id).toBe('wear');
          }
        }
      }
    }
  });

  it('draws everything with the atlas and dyes only simple clothes', async () => {
    const registry = shippedRegistry(render);
    for (const { families } of Object.values(render.visuals.wardrobe!.classes)) {
      for (const [family, { asset }] of Object.entries(families)) {
        const model = await registry.model(asset);
        // Every node is drawn with the atlas of the class; bare skin would need the colour of the skin.
        model.scene.traverse(({ userData }) => {
          if (userData.slot !== undefined) expect(userData.role, asset).toBe('armour');
        });
        const dyed = [...piecesFor(model, 'sturdy').values()].filter((piece) => piece.dyed);
        expect(dyed.length > 0, asset).toBe(family === 'plain');
      }
    }
  });

  it('shares finished pieces, also under a robe, and then answers at once', async () => {
    const registry = shippedRegistry(render);
    const body = registry.model('asset.body_sturdy');
    const look = lookOf(MAGE, { chest: familyItem('glade'), head: familyItem('ridge') });
    const loaded = await body;
    expect(peekWorn(look.worn!, look.parts, registry, loaded)).toBeNull();
    const first = await loadWorn(look.worn!, look.parts, registry, body);
    const again = peekWorn(look.worn!, look.parts, registry, loaded)!;
    expect(again.pieces.map(({ piece }) => piece)).toEqual(first.pieces.map(({ piece }) => piece));
    again.pieces.forEach(({ piece }, i) => expect(piece).toBe(first.pieces[i]!.piece));
    expect(again.parts).toEqual(first.parts);
    // The uncovered trousers of the family are still whole.
    const plain = pieceStoreOf(registry).peek('asset.wear_mage_plain', 'sturdy')!.get('legs')!;
    expect(topOf(plain, loaded)).toBeGreaterThan(0.6);
    // A second body of another class shares the files, not the shape.
    await registry.model('asset.body_slender');
    const files = registry.requests.length;
    await loadWorn(lookOf(MAGE, {}, { body: 'slender' }).worn!, [], registry, body);
    expect(registry.requests.length).toBe(files);
  });

  it('puts simple clothes in place of a broken family and gives up when those fail', async () => {
    const items = { chest: familyItem('guild'), head: familyItem('guild') };
    const look = lookOf(WARDEN, items);
    const broken = shippedRegistry(render, ['game/wear/warden/guild.glb']);
    const { pieces, parts } = await loadWorn(
      look.worn!,
      look.parts,
      broken,
      broken.model('asset.body_sturdy'),
    );
    const plain = pieceStoreOf(broken).peek('asset.wear_warden_plain', 'sturdy')!;
    for (const { piece } of pieces) expect(piece).toBe(plain.get(piece.slot));
    // The cap of the simple clothes decides about the hair.
    expect(parts.map(({ assetId }) => assetId)).toContain('asset.hair_long_cap');

    const nothing = shippedRegistry(render, ['game/wear/warden/plain.glb']);
    await expect(
      loadWorn(look.worn!, look.parts, nothing, nothing.model('asset.body_sturdy')),
    ).rejects.toThrow(/plain\.glb/);
  });

  it('gives worn looks a key of their own and no outfit', () => {
    const today = resolveLook(render, WARDEN, '#888888', {});
    const simple = lookOf(WARDEN, {});
    const armed = lookOf(WARDEN, { chest: familyItem('ridge') });
    expect(today.worn).toBeUndefined();
    expect(simple.parts.some((id) => id.includes('outfit'))).toBe(false);
    expect(simple.required).toEqual(['asset.body_sturdy']);
    expect(new Set([today, simple, armed].map(lookModelKey)).size).toBe(3);
  });
});
