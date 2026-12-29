// Everything a set needs for one body: rig, charts of the limbs, vendor parts, atlas, mirrored pairs.
import { bakeAo, computeNormals, cullCovered, pieces, shell, simplify, Soup, Tree } from './geo.js';
import { boneFrame, dome, field, yFrame } from './plate.js';
import { loadPart, loadRig, mirror } from './rig.js';
import { reads } from './env.js';
import { lock, next } from './lock.js';
import { register } from './register.js';

const MALE_NAMES = {
  Ranger_Feet_Kneepads: 'Ranger_Feet_KneePads',
  Ranger_Acc_Pauldrons: 'Ranger_Acc_Pauldron',
};

const APART = new Set(['Peasant_Legs', 'Ranger_Legs', 'Ranger_Head_Hood']);

/** Joint with the largest weight of a triangle. */
const strongest = (rig, soup, t) => {
  const sum = new Map();
  for (let k = t * 12; k < t * 12 + 12; k += 1)
    sum.set(soup.joint[k], (sum.get(soup.joint[k]) ?? 0) + soup.weight[k]);
  return rig.joints[[...sum].sort((a, b) => b[1] - a[1])[0][0]];
};

export async function createKit({ body, atlas, paired = false }) {
  const rig = await loadRig(body);
  const sturdy = body === 'sturdy';
  // Slender in lockstep: parts of the pack are the sturdy ones, laid onto the slender ones (register.js).
  const twin = !sturdy && paired ? await loadRig('sturdy') : null;
  const naked = await loadPart(rig, `base/Superhero_${sturdy ? 'Male' : 'Female'}_FullBody.gltf`, {
    only: /^Super[Hh]ero/,
  });
  const byJoint = (soup, accept) => soup.filter((_, t) => accept(strongest(rig, soup, t)));
  const limb = /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb)/;
  const trees = {
    torso: new Tree(byJoint(naked, (j) => !limb.test(j) && !/^(calf|foot|ball|Head)/.test(j))),
    arm: new Tree(byJoint(naked, (j) => limb.test(j) && j.endsWith('_l'))),
    leg: new Tree(byJoint(naked, (j) => /^(thigh|calf|foot|ball)/.test(j) && j.endsWith('_l'))),
    head: new Tree(byJoint(naked, (j) => /^(Head|neck)/.test(j))),
  };
  const at = (name) => rig.at(name);
  const y = {
    ankle: at('foot_l').y,
    knee: at('calf_l').y,
    hip: at('thigh_l').y,
    pelvis: at('pelvis').y,
    waist: at('spine_01').y,
    belly: at('spine_02').y,
    chest: at('spine_03').y,
    shoulder: at('upperarm_l').y,
    neck: at('neck_01').y,
    head: at('Head').y,
    crown: trees.head.soup.bounds().max[1],
  };
  const frames = {
    torso: yFrame([0, 0, -0.025]),
    neck: yFrame([0, 0, at('neck_01').z + 0.012]),
    upperarm: boneFrame(at('upperarm_l'), at('lowerarm_l')),
    forearm: boneFrame(at('lowerarm_l'), at('hand_l')),
    hand: boneFrame(at('hand_l'), at('middle_01_l')),
    thigh: boneFrame(at('thigh_l'), at('calf_l')),
    shin: boneFrame(at('calf_l'), at('foot_l')),
  };
  const len = Object.fromEntries(
    Object.entries(frames)
      .filter(([, f]) => f.length)
      .map(([k, f]) => [k, f.length]),
  );
  // Torso, neck: h = height above the ground (m). Limbs (left side): h = metres from the upper joint towards the lower.
  const charts = {
    torso: field(trees.torso, frames.torso, {
      h: [y.hip - 0.12, y.neck + 0.01],
      reach: 0.34,
      nh: 56,
    }),
    neck: field(trees.head, frames.neck, {
      h: [y.neck - 0.05, y.head + 0.02],
      reach: 0.16,
      nh: 16,
    }),
    upperarm: field(trees.arm, frames.upperarm, { h: [-0.04, len.upperarm + 0.03], reach: 0.16 }),
    forearm: field(trees.arm, frames.forearm, { h: [-0.03, len.forearm + 0.02], reach: 0.14 }),
    hand: field(trees.arm, frames.hand, { h: [-0.03, len.hand + 0.1], reach: 0.12 }),
    thigh: field(trees.leg, frames.thigh, { h: [-0.02, len.thigh + 0.04], reach: 0.17 }),
    shin: field(trees.leg, frames.shin, { h: [-0.05, len.shin], reach: 0.15 }),
  };
  let count = 0;
  let state = 12345;
  const headBox = trees.head.soup.filter(([, cy]) => cy > y.head + 0.02).bounds();
  const vendorCache = new Map();
  const kit = {
    /** Size of hard parts (pauldrons, domes) for this body: 1 sturdy, 0.86 slender. */
    big: sturdy ? 1 : 0.86,
    rig,
    body,
    sturdy,
    atlas,
    trees,
    charts,
    frames,
    y,
    len,
    at,
    naked,
    headBox,
    /** Deterministic numbers: every build of a set gives the same file. */
    reset() {
      count = 0;
      state = 12345;
    },
    seed: () => (count += 1),
    random() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    },
    dome,
    /** A left piece that also exists on the right: stored once, mirrored by the client. */
    both(soup) {
      const out = soup.clone();
      out.pair.fill(1);
      return out;
    },
    /** The left half of a symmetrical vendor part as such a pair. */
    leftOf(soup) {
      const out = soup.filter(([x]) => x > 0);
      out.pair.fill(1);
      return out;
    },
    /** With the right halves drawn out (what the player sees). */
    expand: (soup) => expand(rig, soup),
    mirror: (soup) => mirror(rig, soup),
    byJoint,
    pieces,
    /**
     * `Ranger_Body`, `Peasant_Feet`, ...: a part of the CC0 outfit pack for this body, its texture wired to the atlas. `bare` = the shape alone, for an
     * atlas without its texture: the caller lays a cell on it (`remap`).
     */
    async vendor(name, { bare = false, ...options } = {}) {
      const key = `${name}|${JSON.stringify(options)}${bare ? '|bare' : ''}`;
      // Cached parts count as sources of every family that uses them.
      reads(
        'parts',
        `outfits/${sturdy ? 'Male' : 'Female'}_${sturdy ? (MALE_NAMES[name] ?? name) : name}.gltf`,
      );
      if (!vendorCache.has(key)) {
        const own = sturdy ? (MALE_NAMES[name] ?? name) : name;
        const texture = name.startsWith('Peasant') ? 'peasant' : 'ranger';
        const look = bare ? { zoneAt: () => 'cloth' } : atlas.vendorPart(texture);
        const more = { ...look, ...options };
        const part = await loadPart(rig, `outfits/${sturdy ? 'Male' : 'Female'}_${own}.gltf`, more);
        // Two different garments (wide and tight trousers), not one in two sizes: each body keeps its own triangles.
        const apart = twin && APART.has(name);
        if (apart) part.tag = part.tag.map((tag) => `L${tag}`);
        if (!twin || apart) vendorCache.set(key, part);
        else {
          let male = await loadPart(twin, `outfits/Male_${MALE_NAMES[name] ?? name}.gltf`, more);
          let rest = null;
          if (name === 'Ranger_Arms') {
            // Gloves are shared, the bare sleeves are not: a man's shoulder shows as a step on the slender one.
            const hand = (one, soup, t) =>
              /^(hand|index|middle|ring|pinky|thumb)/.test(strongest(one, soup, t));
            male = male.only((t) => hand(twin, male, t));
            rest = part.only((t) => !hand(rig, part, t));
            rest.tag = rest.tag.map((tag) => `L${tag}`);
          }
          const laid = register(male, twin, part, rig);
          vendorCache.set(key, rest ? laid.add(rest) : laid);
        }
      }
      return vendorCache.get(key).clone();
    },
    computeNormals,
    simplify,
    /** The body itself as tight cloth, a left half that is mirrored (`triangles` = both sides): `kit.skinTight((joint) => /spine/.test(joint), 0.004, 400)`. */
    async skinTight(accept, gap, triangles, whole = false) {
      const key = `body|${accept}`;
      if (twin && !vendorCache.has(key)) {
        // Only this part of the body, so that no vertex lands on another limb.
        const mode = lock.mode;
        lock.mode = 'off';
        const male = await loadPart(twin, 'base/Superhero_Male_FullBody.gltf', {
          only: /^Super[Hh]ero/,
        });
        const near = (one, soup) => soup.only((t) => accept(strongest(one, soup, t)));
        const all = register(near(twin, male), twin, naked, rig);
        vendorCache.set(key, all);
        lock.mode = mode;
      }
      let part;
      if (twin) {
        // The two decisions of the sturdy body: which joints, which half.
        const [joints, half] = [next('filter'), next('filter')];
        const all = vendorCache.get(key);
        part = all.only((t) => joints.kept.get(all.tag[t]) && half.kept.get(all.tag[t]));
        part.pair.fill(1);
      } else part = kit.leftOf(byJoint(naked, accept));
      part.uv = part.uv.map(
        (_, i) =>
          atlas.at(
            'cloth',
            (part.pos[Math.floor(i / 2) * 3] + 0.5) % 1,
            (part.pos[Math.floor(i / 2) * 3 + 1] * 0.9) % 1,
          )[i % 2],
      );
      return shell(await simplify(part, triangles / 2, 0.01), gap, whole);
    },
    /** Own charts: `kit.field(kit.vendorTree(soup), kit.boneFrame(from, to), { h, reach })`. */
    field,
    boneFrame,
    yFrame,
    vendorTree: (soup) => new Tree(soup),
    /** `under` without the triangles that `over` hides (cloth cannot poke through, triangles are saved). */
    cull: (under, over, options) => cullCovered(under, new Tree(expand(rig, over)), options),
  };
  return kit;
}

const expand = (rig, soup) =>
  soup.clone().add(
    mirror(
      rig,
      soup.only((t) => soup.pair[t] === 1),
    ),
  );

/** No corner of the soup is darker than `least(kit, point)`, a share of its own brightness: where the rest pose hides cloth that a move opens. */
function lighten(kit, soup, least) {
  for (let c = 0; c < soup.zone.length; c += 1)
    soup.shade[c] = Math.max(soup.shade[c], least(kit, soup.pos.slice(c * 3, c * 3 + 3)));
}

/** Ambient occlusion over the whole dressed figure (pieces, head) and the way back to the bind pose is the caller's. */
export function shadeSet(kit, slots, options) {
  const all = new Soup().add(kit.trees.head.soup);
  const seen = (soup) =>
    expand(
      kit.rig,
      soup.named().only((t) => !soup.cut[t]),
    );
  for (const { soup, skin } of Object.values(slots)) {
    all.add(seen(soup));
    if (skin) all.add(seen(skin));
  }
  const tree = new Tree(all);
  for (const slot of Object.values(slots)) {
    slot.soup = bakeAo(slot.soup, tree, options);
    if (options?.least) lighten(kit, slot.soup, options.least);
    if (slot.skin) slot.skin = bakeAo(slot.skin, tree, options);
  }
}
