/**
 * Generator of the visible armour, weapons and staffs (ADR 0084): plain JavaScript modelling code, run locally by `pnpm assets:wardrobe`
 * (tools/asset-pipeline/src/wardrobe.ts writes the files, recipes, manifest and evidence). Same input = same bytes.
 *
 * `clothes/` sets of both classes and their atlases · `shields/` · `weapons/` · `staffs/` · `hair/` cuts of the player's hair for hoods and
 * caps · `lib/` geometry kit, skeleton, paint. How the look came about: docs/assets.md.
 */
import { BODIES, buildFamily, FAMILIES, FOLK, openClass, paintedAtlas } from './clothes/build.js';
import { shippedAtlas } from './clothes/atlas.js';
import { buildHair } from './hair/cuts.js';
import { headCloth, restOf } from './hair/fit.js';
import { folders, io, takeReads } from './lib/env.js';
import { buildShields } from './shields/shields.js';
import { buildStaffs } from './staffs/build.js';
import { buildWeapons } from './weapons/build.js';

export { FAMILIES };

const HAIR_READS = {
  long: 'Hair_Long',
  buns: 'Hair_Buns',
  parted: 'Hair_SimpleParted',
  short_sturdy: 'Hair_Buzzed',
  short_slender: 'Hair_BuzzedFemale',
};

/**
 * Builds everything. `where` = the three folders of lib/env.js. Returns `[{ id, file, kind, bytes, reads }]`: asset id, path under
 * `game/wear/`, `reads` = `parts:<file>` (CC0 packs), `paintings:<sheet>` (own work) or `hair:<model>`.
 */
export async function buildWardrobe(where, log = () => undefined) {
  Object.assign(folders, where);
  const out = [];
  const put = (id, file, kind, { bytes, reads }) => {
    out.push({ id: `asset.${id}`, file, kind, bytes, reads });
    log(`${id.padEnd(28)} ${String(bytes.byteLength).padStart(8)} B`);
  };
  const heads = { hood: { sturdy: [], slender: [] }, cap: { sturdy: [], slender: [] } };
  const rests = { sturdy: await restOf('sturdy'), slender: await restOf('slender') };
  let kits;
  for (const cls of ['warden', 'mage']) {
    const wardrobe = await openClass(cls);
    const drawn = [];
    for (const family of FAMILIES[cls]) {
      const set = await buildFamily(cls, family, wardrobe);
      drawn.push(set.bytes);
      put(`wear_${cls}_${family}`, `${cls}/${family}.glb`, 'model', set);
      const cut = await cutOf(set.bytes);
      if (cut in heads)
        for (const body of BODIES)
          heads[cut][body].push(await headCloth(set.bytes, body, rests[body]));
    }
    for (const family of FOLK[cls]) {
      const set = await buildFamily(cls, family, wardrobe);
      drawn.push(set.bytes);
      put(`wear_folk_${family}`, `folk/${family}.glb`, 'model', set);
    }
    if (cls === 'warden') {
      for (const shield of await buildShields(wardrobe.atlas)) {
        drawn.push(shield.bytes);
        put(`shield_${shield.name}`, `shields/${shield.name}.glb`, 'model', shield);
      }
    }
    const painted = await paintedAtlas(cls, wardrobe);
    put(`tex_wear_${cls}`, `${cls}.webp`, 'texture', {
      bytes: await shippedAtlas(painted.rgba, drawn),
      reads: painted.reads,
    });
    kits = wardrobe.kits;
  }
  for (const kind of ['hood', 'cap']) {
    for (const { style, bytes } of await buildHair(kind, { kits, rests, cloths: heads[kind] })) {
      put(`hair_${style}_${kind}`, `hair/${style}_${kind}.glb`, 'model', {
        bytes,
        reads: [`hair:${HAIR_READS[style]}`],
      });
    }
  }
  takeReads();
  const weapons = await buildWeapons();
  for (const piece of weapons.pieces) {
    const { item, shield } = piece;
    put(
      shield ? `shield_${shield}` : `weapon_${item}`,
      shield ? `shields/${shield}.glb` : `weapons/${item}.glb`,
      'model',
      piece,
    );
  }
  put('tex_wear_weapons', 'weapons.webp', 'texture', weapons.texture);
  const staffs = await buildStaffs();
  for (const piece of staffs.pieces) put(piece.item, `staffs/${piece.item}.glb`, 'model', piece);
  put('tex_wear_staffs', 'staffs.webp', 'texture', staffs.texture);
  return out;
}
/** Which cut of the hair the head piece of a set asks for. */
async function cutOf(bytes) {
  const doc = await io.readBinary(bytes);
  return (
    doc
      .getRoot()
      .listNodes()
      .map((node) => node.getExtras().hair)
      .find(Boolean) ?? 'whole'
  );
}
