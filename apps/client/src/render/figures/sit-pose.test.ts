/** How the shipped bodies sit in the clothes and with the things of the game: on the ground, hands on the knees. */
import type { SitPoseName } from '@ronnage/content-schema';
import { AnimationMixer, type Object3D, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveLook } from './appearance-render';
import { assembleCharacter, loadCharacterAssets } from './character-figure';
import { eased, sitBlend, sitRulesOf, SitPoseApplier } from './sit-pose';
import { piecesOfWorn } from './wardrobe/pieces';
import { hasContent, shippedCatalogs, shippedRegistry } from './wardrobe/shipped-fixture';

describe('sitBlend (M4.8)', () => {
  it('moves linearly towards the target over the time and stops there', () => {
    expect(sitBlend(0, true, 0.15, 0.3)).toBeCloseTo(0.5);
    expect(sitBlend(0.5, true, 0.3, 0.3)).toBe(1);
    expect(sitBlend(1, false, 0.075, 0.3)).toBeCloseTo(0.75);
    expect(sitBlend(0.1, false, 1, 0.3)).toBe(0);
    expect(sitBlend(1, true, 0.1, 0.3)).toBe(1);
    expect([eased(0), eased(0.5), eased(1)]).toEqual([0, 0.5, 1]);
  });

  it('jumps without a blend time and survives bad input', () => {
    expect(sitBlend(0, true, 0.01, 0)).toBe(1);
    expect(sitBlend(Number.NaN, true, 0.1, 0.3)).toBeCloseTo(1 / 3);
    expect(sitBlend(0.5, true, Number.NaN, 0.3)).toBe(0.5);
    expect(sitBlend(2, false, -1, 0.3)).toBe(1);
  });
});

describe('sitRulesOf', () => {
  it('leaves a figure without rules standing', () => {
    expect(sitRulesOf(null, 'class.warden').pose).toBeNull();
    expect(sitRulesOf({}, 'class.warden').sitting).toBeNull();
  });
});

const FAMILIES = ['guild', 'glade', 'lakeside', 'ridge', 'highland', 'ashen', 'beacon', 'keeper'];
const CLASSES = {
  'class.warden': ['ninth_voice_mace', 'ninth_voice_shield'],
  'class.rune_mage': ['ninth_voice_staff', 'willow_charm'],
} as const;
type ClassId = keyof typeof CLASSES;

function wornOf(family: string, classId: ClassId): string {
  if (family === 'plain') return ',quilted_vest,wool_trousers,work_gloves,worn_boots';
  const chest = family === 'glade' ? 'jerkin' : classId === 'class.warden' ? 'armor' : 'robe';
  return `,${family}_${chest},${family}_leggings,${family}_gloves,${family}_boots`;
}

describe.skipIf(!hasContent)('a seated character', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  const registry = hasContent ? shippedRegistry(render) : (undefined as never);

  const seat = async (
    classId: ClassId,
    body: string,
    family = 'plain',
    name?: SitPoseName,
    hands = true,
  ) => {
    const pieces = piecesOfWorn(wornOf(family, classId), classId, render.visuals.wardrobe, items);
    const [weapon, offhand] = CLASSES[classId].map((id) => items.items[`item.${id}`]!.visual!);
    const held = hands ? { weapon, offhand } : { weapon: null, offhand: null };
    const look = resolveLook(render, classId, '#888888', { body }, held, pieces);
    const model = assembleCharacter(
      look,
      await loadCharacterAssets(look, registry, render),
      render,
    );
    const { object } = model;
    const { sitting, pose } = sitRulesOf(render.visuals.characters.rules, classId, name);
    const heads = object.getObjectByName('Head')!;
    object.updateMatrixWorld(true);
    const standingHead = heads.getWorldPosition(new Vector3()).y;
    const applier = new SitPoseApplier(object, sitting!);
    const mixer = new AnimationMixer(object);
    mixer.clipAction(model.clips.idle!).play();
    mixer.setTime(0.4);
    const at = (bone: string) => object.getObjectByName(bone)!.getWorldPosition(new Vector3());
    const sit = (weight: number, timeS = 0, slope = { left: 0, ahead: 0 }) => {
      applier.use(pose!);
      applier.apply(weight, timeS, slope);
      model.steady();
      object.updateMatrixWorld(true);
    };
    return { model, object, applier, mixer, at, sit, pose: pose!, standingHead };
  };

  const everybody = (Object.keys(CLASSES) as ClassId[]).flatMap((classId) =>
    ['sturdy', 'slender'].map((body) => [classId, body] as const),
  );

  it.each(everybody)('%s, %s: rests on the ground with the hands on the knees', async (c, body) => {
    const { at, sit, pose, standingHead } = await seat(c, body);
    sit(1);
    expect(at('thigh_l').y).toBeCloseTo(pose.hip_m, 2);
    for (const side of ['l', 'r'] as const) {
      const wanted = at(`calf_${side}`).add(new Vector3(...pose.arms![side].wrist));
      expect(at(`hand_${side}`).distanceTo(wanted), side).toBeLessThan(0.04);
      // Knees and ankles lie on the ground, neither in it nor above it.
      for (const [joint, most] of [
        ['calf', 0.22],
        ['foot', 0.14],
      ] as const) {
        const { y } = at(`${joint}_${side}`);
        expect(y, `${joint}_${side}`).toBeGreaterThan(0.03);
        expect(y, `${joint}_${side}`).toBeLessThan(most);
      }
    }
    // A straight back: the head stands over the seat.
    const [head, pelvis] = [at('Head'), at('pelvis')];
    expect(Math.hypot(head.x - pelvis.x, head.z - pelvis.z)).toBeLessThan(0.12);
    // `drop_m` puts the name over the head and the figure of `low` to the same height.
    expect(standingHead - head.y).toBeCloseTo(pose.drop_m, 1);
    expect(Math.abs(standingHead - head.y - pose.drop_m)).toBeLessThan(0.05);
  });

  it('the warden crosses the legs, the mage sits on the heels', async () => {
    const warden = await seat('class.warden', 'sturdy');
    warden.sit(1);
    expect(warden.at('foot_l').x).toBeLessThan(warden.at('foot_r').x);
    expect(warden.at('calf_l').x - warden.at('calf_r').x).toBeGreaterThan(0.7);
    const mage = await seat('class.rune_mage', 'slender');
    mage.sit(1);
    for (const side of ['l', 'r']) {
      expect(mage.at(`foot_${side}`).z).toBeLessThan(mage.at(`calf_${side}`).z - 0.4);
      expect(mage.at(`calf_${side}`).z).toBeGreaterThan(mage.at('pelvis').z + 0.25);
    }
  });

  it('keeps the legs out ahead for whoever sits on something that moves', async () => {
    const { at, sit } = await seat('class.warden', 'sturdy', 'plain', 'stretched');
    sit(1);
    for (const side of ['l', 'r']) {
      expect(at(`foot_${side}`).z).toBeGreaterThan(at(`thigh_${side}`).z + 0.8);
      expect(at(`foot_${side}`).y).toBeLessThan(0.16);
    }
  });

  it.each(everybody)('%s, %s: never dips into the ground on the way', async (classId, body) => {
    const { at, sit, object } = await seat(classId, body);
    let before: number | null = null;
    for (let step = 0; step <= 50; step++) {
      sit(step / 50);
      for (const part of ['foot_l', 'foot_r', 'ball_l', 'ball_r', 'calf_l', 'calf_r']) {
        expect(at(part).y, `${part} at ${step / 50}`).toBeGreaterThan(0.005);
      }
      // No jump, not even where the seat takes over from the feet.
      const { y } = object.position;
      if (before !== null) expect(Math.abs(y - before), `${step / 50}`).toBeLessThan(0.05);
      before = y;
    }
  });

  it.each(
    (Object.keys(CLASSES) as ClassId[]).flatMap((classId) =>
      ['plain', ...FAMILIES].map((family) => [family, classId] as const),
    ),
  )('%s of %s stays above the ground', async (family, classId) => {
    for (const body of ['sturdy', 'slender']) {
      const { object, sit } = await seat(classId, body, family, undefined, false);
      sit(1);
      const point = new Vector3();
      object.traverse((node) => {
        if (!(node instanceof SkinnedMesh)) return;
        const mesh = node as SkinnedMesh;
        const { count } = mesh.geometry.getAttribute('position');
        let deep = 0;
        for (let i = 0; i < count; i++) {
          mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
          // A hem may lie on uneven ground, a shin may not be gone.
          if (point.y < -0.05) deep += 1;
        }
        expect(deep / count, `${family} ${body} ${mesh.name}`).toBeLessThan(0.02);
      });
    }
  });

  it('breathes: the chest moves, the hands hardly', async () => {
    const { at, sit } = await seat('class.rune_mage', 'sturdy');
    sit(1, 1.1);
    const [chest, hand] = [at('neck_01'), at('hand_l')];
    sit(1, 3.3);
    expect(at('neck_01').distanceTo(chest)).toBeGreaterThan(0.003);
    expect(at('hand_l').distanceTo(hand)).toBeLessThan(0.03);
  });

  it('leans with the ground, the back stays nearly upright', async () => {
    const { at, sit, object } = await seat('class.warden', 'sturdy');
    sit(1, 0, { left: 0.3, ahead: 0 });
    // The left knee lies as much higher as the ground under it.
    const knees = at('calf_l').sub(at('calf_r'));
    expect(knees.y / knees.x).toBeCloseTo(0.3, 1);
    const back = at('Head').sub(at('spine_01'));
    expect(Math.abs(back.x) / back.y).toBeLessThan(0.12);
    sit(1, 0, { left: 0, ahead: 5 });
    const up = new Vector3(0, 1, 0).applyQuaternion(object.quaternion);
    const most = render.visuals.characters.rules.sitting!.slope_max_deg;
    expect((up.angleTo(new Vector3(0, 1, 0)) * 180) / Math.PI).toBeCloseTo(most, 3);
    sit(0);
    expect(object.quaternion.angleTo(new Quaternion())).toBeCloseTo(0);
  });

  it.each(everybody)('%s, %s: keeps its place and the ground on a slope', async (classId, body) => {
    const { at, sit, pose, object } = await seat(classId, body);
    for (const [left, ahead] of [
      [0.4, 0],
      [-0.4, 0],
      [0, 0.4],
      [0, -0.4],
    ] as const) {
      for (const weight of [0.3, 0.7, 1]) {
        sit(weight, 0, { left, ahead });
        const hip = at('thigh_l').add(at('thigh_r')).multiplyScalar(0.5);
        expect(Math.hypot(hip.x, hip.z), `${left} ${ahead} ${weight}`).toBeLessThan(0.25);
        for (const part of ['calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r']) {
          const { x, y, z } = at(part);
          // On the way it leans only a part of the slope, like somebody who stands there.
          const most = weight === 1 ? 0 : -0.08;
          expect(y - x * left - z * ahead, `${part} ${left} ${ahead}`).toBeGreaterThan(most);
        }
      }
      // As high over the slope as over level ground.
      const { x, y, z } = at('thigh_l');
      const above = (y - x * left - z * ahead) / Math.hypot(left, 1, ahead);
      expect(above).toBeCloseTo(pose.hip_m, 2);
    }
    sit(0);
    expect(object.position.toArray()).toEqual([0, 0, 0]);
  });

  it('adds nothing up when the mixer did not write the bones, and stands up as it was', async () => {
    const { object, sit } = await seat('class.warden', 'slender');
    const bones: Object3D[] = [];
    object.traverse((node) => void bones.push(node));
    const now = () => bones.flatMap((b) => [...b.quaternion.toArray(), ...b.position.toArray()]);
    const standing = now();
    sit(1, 0);
    const seated = now();
    sit(1, 0);
    sit(1, 0);
    now().forEach((value, i) => expect(value).toBeCloseTo(seated[i]!, 5));
    sit(0);
    now().forEach((value, i) => expect(value).toBeCloseTo(standing[i]!, 5));
  });
});
