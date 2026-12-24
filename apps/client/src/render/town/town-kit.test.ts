import type { MapProp, PropModel, PropStyle } from '@ronnage/content-schema';
import { Color, Mesh, type BufferGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render-quality';
import { fakeAtmosphereUniforms } from '../world/fake-uniforms';
import { BuildingFade, buildingsInTheWay, cutHeight, fadeBoxOf } from './building-fade';
import { buildTownBuilding, houseShape } from './building-kit';
import { groundLineOf } from './ground-line';
import { roofLine, type KitContext } from './kit-parts';
import { KitWriter, toGeometry, TOWN_LAYERS, TOWN_SURFACES } from './kit-writer';
import { createTownLayer } from './town-layer';
import {
  createTownMaterial,
  createTownUniforms,
  nightProgress,
  setTownMaterialDetail,
  TOWN_FADE_SLOTS,
} from './town-material';
import { TOWN_KIT_MODELS } from './town-models';
import { planTownBuildings, planTownSectors, type TownBuildingPlan } from './town-plan';
import { townLayerBytes, writeTownLayer, type Pixels, type TownSources } from './town-textures';
import { TOWN_CUT_M, TOWN_GATE_CUT_M, type TownContext } from './types';

const STYLES: readonly PropStyle[] = ['timber', 'plaster', 'stone_base', 'brick'];

function house(x: number, z: number, extra: Partial<MapProp> = {}): MapProp {
  return {
    model: 'town_house',
    x,
    z,
    rot: 0,
    scale: 1,
    width: 9,
    depth: 8.5,
    height: 8,
    style: 'timber',
    storeys: 2,
    ...extra,
  };
}

const heights: Partial<Record<PropModel, number>> = { town_house: 8 };
const kitProp = (model: PropModel): MapProp => ({
  model,
  x: 40,
  z: 40,
  rot: 0.4,
  scale: 1,
  ...(heights[model] ? { height: heights[model] } : {}),
});

const plansOf = (props: readonly MapProp[]) => planTownBuildings(planTownSectors(props));

function build(plan: TownBuildingPlan, far = false, extra: Partial<KitContext> = {}) {
  const w = new KitWriter();
  const moving = far ? null : new KitWriter(true);
  buildTownBuilding(
    { plan, w, moving, far, foundation: 0.3, waterDrop: 0.6, ...extra },
    { y: 5, foundation: 0.3 },
  );
  return { w, moving };
}

const only = (prop: MapProp): TownBuildingPlan => plansOf([prop]).get(prop) as TownBuildingPlan;

/** Every number finite, every normal a unit vector on the side the triangle is seen from. */
function expectSound(w: KitWriter, label: string): void {
  expect(w.position.every(Number.isFinite), `${label}: positions`).toBe(true);
  expect(w.uv.every(Number.isFinite), `${label}: uvs`).toBe(true);
  const index = w.indices();
  const p = (i: number) => new Vector3().fromArray(w.position, i * 3);
  const n = (i: number) => new Vector3().fromArray(w.normal, i * 3);
  let bad = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]] as [number, number, number];
    const face = p(b)
      .sub(p(a))
      .cross(p(c).sub(p(a)));
    if (face.length() < 1e-7) continue;
    if (face.normalize().dot(n(a)) < 0.3 || Math.abs(n(a).length() - 1) > 1e-3) bad++;
  }
  expect(bad, `${label}: normals against the winding`).toBe(0);
}

describe('M6.3 town kit: geometry', () => {
  it('draws every kit model soundly, near and far, within its triangle limit', () => {
    for (const model of [...TOWN_KIT_MODELS, 'bridge' as const]) {
      const prop: MapProp =
        model === 'bridge' ? { ...kitProp(model), style: 'stone_base' } : kitProp(model);
      const plan = only(prop);
      const near = build(plan);
      const far = build(plan, true);
      expectSound(near.w, model);
      expectSound(far.w, `${model} far`);
      if (near.moving) expectSound(near.moving, `${model} moving`);
      expect(near.w.triangles, model).toBeGreaterThan(20);
      // The town hall has four dressed sides and a clock tower.
      expect(near.w.triangles, model).toBeLessThanOrEqual(model === 'town_hall' ? 4000 : 3000);
      // + the dark room of a dissolved building (`cutaway.ts`), about 18 of them; the coping on both stumps of a gate 24 more.
      expect(far.w.triangles, model).toBeLessThanOrEqual(800);
      expect(far.w.triangles, model).toBeLessThanOrEqual(near.w.triangles);
    }
  });

  it('draws two hundred different houses soundly and within their limits', () => {
    const limits = [1320, 2120, 2720];
    let gables = 0;
    let stepped = 0;
    const silhouettes = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const storeys = (i % 3) + 1;
      const prop = house(i * 40.37, 12.5 + (i % 7), {
        style: STYLES[i % 4] as PropStyle,
        storeys,
        height: [5.5, 8, 10.5][storeys - 1] as number,
        width: 7 + (i % 5),
      });
      const plan = only(prop);
      const near = build(plan);
      const far = build(plan, true);
      expectSound(near.w, `house ${i}`);
      expectSound(far.w, `house ${i} far`);
      expect(near.w.triangles).toBeLessThanOrEqual(limits[storeys - 1] as number);
      expect(far.w.triangles).toBeLessThanOrEqual(560);
      const shape = houseShape(plan);
      if (shape.gableFront) gables++;
      if (shape.stepped) stepped++;
      silhouettes.add(
        [
          shape.gableFront,
          shape.stepped,
          shape.roof.hip.map((h) => h > 0).join(),
          shape.out.join(),
        ].join('|'),
      );
    }
    // No row of identical barracks.
    expect(gables).toBeGreaterThan(50);
    expect(gables).toBeLessThan(170);
    expect(stepped).toBeGreaterThan(3);
    expect(silhouettes.size).toBeGreaterThanOrEqual(12);
  });

  it('draws the styled pieces of the port soundly: garden wall, pier, its edge, the waystone', () => {
    for (const [model, style, size] of [
      ['hedge', 'stone_base', { width: 4.4, depth: 0.6, height: 0.85 }],
      ['dock', 'timber', { width: 6, depth: 28, height: 0.1 }],
      ['quay_wall', 'timber', { width: 10, depth: 1.1, height: 3.5 }],
      ['waystone', 'stone_base', {}],
    ] as const) {
      const plan = only({ ...kitProp(model), style, ...size });
      const near = build(plan);
      const far = build(plan, true);
      expectSound(near.w, model);
      expectSound(far.w, `${model} far`);
      expect(near.w.triangles, model).toBeLessThanOrEqual(1500);
      expect(far.w.triangles, model).toBeLessThanOrEqual(200);
    }
  });

  it('keeps a flag and its pole in one mesh, so no cloth ever floats', () => {
    const { w, moving } = build(only({ ...kitProp('lighthouse'), rot: 0 }));
    const pole = TOWN_SURFACES.indexOf('pole');
    const kinds = (writer: KitWriter) =>
      writer.data.filter((_, i) => i % 4 === 0).map((code) => Math.floor(code / 16));
    expect(kinds(moving as KitWriter)).toContain(pole);
    expect(kinds(w)).not.toContain(pole);
  });

  it('hangs the guild signs on the walls, not in the middle of the house', () => {
    for (let i = 0; i < 40; i++) {
      const prop = house(i * 53.1, 80);
      const { moving } = build(only(prop));
      const at = (moving as KitWriter).position;
      for (let k = 0; k < at.length; k += 3) {
        const dx = Math.abs((at[k] as number) - prop.x) - 4.5;
        const dz = Math.abs((at[k + 2] as number) - prop.z) - 4.25;
        expect(Math.max(dx, dz)).toBeGreaterThan(-0.3);
      }
    }
  });

  it('stays the same for the same place, whatever else stands on the map', () => {
    const prop = house(100, 100);
    const alone = build(only(prop)).w;
    const later = plansOf([house(300, 300), prop]).get(prop) as TownBuildingPlan;
    const again = build(later).w;
    expect(again.position).toEqual(alone.position);
    expect(again.tint).toEqual(alone.tint);
  });

  it('keeps houses on their plot: only eaves, jetties, steps and awnings reach over the street', () => {
    for (let i = 0; i < 40; i++) {
      const prop = house(i * 31.7, 50, {
        style: STYLES[i % 4] as PropStyle,
        storeys: 3,
        height: 10,
      });
      const { w } = build(only(prop));
      for (let k = 0; k < w.position.length; k += 3) {
        const dx = Math.abs((w.position[k] as number) - prop.x) - 4.5;
        const dz = Math.abs((w.position[k + 2] as number) - prop.z) - 4.25;
        expect(Math.max(dx, dz)).toBeLessThan(1.75);
        // Below head height nothing sticks out farther than the door steps.
        if ((w.position[k + 1] as number) < 5 + 1.8) expect(Math.max(dx, dz)).toBeLessThan(0.75);
      }
    }
  });

  it('never lets an arch of the bridge rise above its deck, however high the water', () => {
    const prop: MapProp = { ...kitProp('bridge'), style: 'stone_base', rot: 0 };
    for (const waterDrop of [0, 0.2, 0.6, 2]) {
      const { w } = build(only(prop), false, { waterDrop });
      // Faces that look down belong to the arches: they must lie under the deck (local y 0.1).
      for (let i = 0; i < w.normal.length / 3; i++) {
        if ((w.normal[i * 3 + 1] as number) > -0.2) continue;
        if (Math.abs((w.position[i * 3 + 2] as number) - prop.z) > 1.2) continue;
        expect((w.position[i * 3 + 1] as number) - 5).toBeLessThan(0);
      }
    }
  });

  it('leaves the gateway open', () => {
    const prop: MapProp = { ...kitProp('town_gate'), rot: 0, width: 10, depth: 4, height: 9 };
    const { w } = build(only(prop));
    const inside = [];
    for (let i = 0; i < w.position.length; i += 3) {
      const x = Math.abs((w.position[i] as number) - prop.x);
      const y = (w.position[i + 1] as number) - 5;
      if (x < 3 && y > 0.1 && y < 2.8) inside.push([x, y]);
    }
    expect(inside).toEqual([]);
  });

  it('packs into 32-byte-friendly attributes, solid triangles first', () => {
    const { w } = build(only(house(10, 10)));
    const geometry = toGeometry(w) as BufferGeometry;
    const count = geometry.getAttribute('position').count;
    for (const name of ['normal', 'uv', 'townTint', 'townData']) {
      expect(geometry.getAttribute(name).count, name).toBe(count);
    }
    expect(geometry.index?.count).toBe(w.triangles * 3);
    expect(w.solidIndices).toBeGreaterThan(0);
    expect(w.solidIndices).toBeLessThan(w.triangles * 3);
    expect(toGeometry(new KitWriter())).toBeNull();
  });
});

describe('M6.3 town kit: plan', () => {
  const row = Array.from({ length: 12 }, (_, i) => house(20 + i * 9, 20, { style: 'plaster' }));

  it('gives neighbours different roofs and walls', () => {
    const plans = plansOf(row);
    for (let i = 1; i < row.length; i++) {
      const a = plans.get(row[i - 1] as MapProp) as TownBuildingPlan;
      const b = plans.get(row[i] as MapProp) as TownBuildingPlan;
      expect(a.roof).not.toBe(b.roof);
      expect(a.wall).not.toBe(b.wall);
    }
    expect(new Set([...plans.values()].map((p) => p.id)).size).toBe(row.length);
  });

  it('knows the walls hidden behind attached houses', () => {
    const plans = plansOf(row);
    const middle = plans.get(row[5] as MapProp) as TownBuildingPlan;
    expect(middle.coveredTo(1, 0)).toBe(8);
    expect(middle.coveredTo(3, 0)).toBe(8);
    expect(middle.coveredTo(0, 0)).toBe(0);
    expect((plans.get(row[0] as MapProp) as TownBuildingPlan).coveredTo(3, 0)).toBe(0);
    // No verge and no hip over the neighbour.
    const shape = houseShape(middle);
    if (!shape.gableFront) expect(shape.roof.verge).toEqual([0, 0]);
  });

  it('recognises named houses by their sign', () => {
    const shop = house(50, 50);
    const sign: MapProp = {
      model: 'shop_sign',
      style: 'sign_potions',
      x: 52,
      z: 54.25,
      rot: 0,
      scale: 1,
    };
    const plans = plansOf([shop, house(80, 50), sign]);
    expect((plans.get(shop) as TownBuildingPlan).role).toBe('alchemist');
    expect([...plans.values()].filter((p) => p.role !== 'house')).toHaveLength(1);
  });

  it('puts the floor at the street and the plinth down to the lowest corner', () => {
    const plan = only(house(50, 50));
    const slope = {
      heightAt: (_x: number, z: number) => 10 + (z - 50) * 0.1,
      waterLevelAt: () => NaN,
    };
    const line = groundLineOf(plan, slope);
    expect(line.y).toBeCloseTo(10 + (4.25 + 0.4) * 0.1, 3);
    expect(line.foundation).toBeCloseTo(2 * (4.25 + 0.4) * 0.1, 3);
    const quay = only({ ...kitProp('quay_wall'), rot: 0 });
    const shore = groundLineOf(quay, {
      heightAt: (_x, z) => (z < 40 ? 0.6 : -3),
      waterLevelAt: (_x, z) => (z > 41 ? -0.4 : NaN),
    });
    expect(shore.y).toBe(0.6);
    expect(shore.waterDrop).toBeCloseTo(1, 5);
    // Beside a pier ramp the coping runs down with it.
    const ramp = groundLineOf(quay, {
      heightAt: (x) => -0.2 + (x - quay.prop.x) * -0.15,
      waterLevelAt: () => -1,
    });
    expect(ramp.slope).toBeCloseTo(-0.15, 5);
    expect(ramp.y).toBeCloseTo(-0.2, 5);
    // The end of a pier reaches over the dredged bed at its corners and still stays at the deck.
    const end = groundLineOf(quay, {
      heightAt: (x) => (Math.abs(x - quay.prop.x) > quay.width / 2 - 0.3 ? -4 : -0.8),
      waterLevelAt: () => -1,
    });
    expect(end.y).toBeCloseTo(-0.8, 5);
    expect(end.slope).toBeCloseTo(0, 5);
  });

  it('flares the eaves and keeps the ridge', () => {
    const { roof } = houseShape(only(house(50, 50)));
    expect(roofLine(roof, 0)).toBeCloseTo(roof.y + roof.rise, 6);
    // The slope is flatter at the eaves than at the ridge.
    const top = roofLine(roof, 0) - roofLine(roof, 0.5);
    const foot = roofLine(roof, roof.span - 0.5) - roofLine(roof, roof.span);
    expect(foot).toBeLessThan(top);
  });
});

describe('M6.3 town kit: seeing the character', () => {
  const props = Array.from({ length: 12 }, (_, i) => house(100, 100 + i * 9));
  const boxes = [...plansOf(props).values()].map((plan) => fadeBoxOf(plan, 0));
  const out = new Int32Array(TOWN_FADE_SLOTS);

  it('fades the houses between the camera and the character, never more than six', () => {
    const count = buildingsInTheWay(boxes, new Vector3(100, 10, 80), new Vector3(100, 0, 106), out);
    expect([...out.slice(0, count)]).toEqual([1]);
    // A street level look along the whole row.
    const all = buildingsInTheWay(boxes, new Vector3(100, 3, 85), new Vector3(100, 0, 130.6), out);
    expect(all).toBeLessThanOrEqual(TOWN_FADE_SLOTS);
    expect(all).toBeGreaterThan(1);
    // Nothing in the way from the open side.
    expect(buildingsInTheWay(boxes, new Vector3(112, 6, 100), new Vector3(107, 0, 100), out)).toBe(
      0,
    );
  });

  it('leaves a house whole when the camera looks at the house itself (photo mode)', () => {
    expect(buildingsInTheWay(boxes, new Vector3(130, 12, 100), new Vector3(100, 0, 100), out)).toBe(
      0,
    );
    expect(buildingsInTheWay(boxes, new Vector3(100, 60, 0), new Vector3(107, 0, 100), out)).toBe(
      0,
    );
  });

  it('dissolves the roof over somebody in the porch of the smithy, not when one looks at the house', () => {
    const smithy: MapProp = {
      model: 'smithy',
      x: 100,
      z: 100,
      rot: 0,
      scale: 1,
      width: 10,
      depth: 10.5,
      height: 8,
    };
    const box = [fadeBoxOf(only(smithy), 0)];
    // The front looks to +z; the camera stands behind the house, or steeply above the porch.
    for (const camera of [new Vector3(100, 12, 82), new Vector3(100, 20, 106)]) {
      expect(buildingsInTheWay(box, camera, new Vector3(100, 0, 103), out)).toBe(1);
      expect(buildingsInTheWay(box, camera, new Vector3(100, 0, 99), out)).toBe(0);
    }
  });

  it('leaves the house alone whose wall one stands in front of, round ones by their circle', () => {
    // House 0 stands at (100, 100); its walls end 0.3 to 0.9 m beside the character.
    const plan = only(house(100, 100));
    const box = [fadeBoxOf(plan, 0)];
    const half = (box[0]?.halfZ ?? 0) - 0.6;
    for (const gap of [0.3, 0.6, 0.9]) {
      const focus = new Vector3(100, 0, 100 + half + gap);
      expect(buildingsInTheWay(box, new Vector3(100, 12, focus.z + 12), focus, out)).toBe(0);
      expect(buildingsInTheWay(box, new Vector3(100, 12, focus.z - 12), focus, out)).toBe(1);
    }
    // The report of 23 December: the windmill at (412, 1192), the character at (415.1, 1197.2).
    const mill = [fadeBoxOf(only({ ...kitProp('windmill'), x: 412, z: 1192, rot: 1.571 }), 0)];
    const focus = new Vector3(415.13, 0, 1197.24);
    for (const [x, z] of [
      [0, 12],
      [12, 0],
      [9, 9],
    ] as const) {
      const camera = (side: number) => new Vector3(focus.x + side * x, 12, focus.z + side * z);
      expect(buildingsInTheWay(mill, camera(1), focus, out)).toBe(0);
    }
    expect(buildingsInTheWay(mill, new Vector3(409, 12, 1187), focus, out)).toBe(1);
    // In the corner of its box, outside the round wall: hidden from the other side.
    const corner = new Vector3(415.6, 0, 1195.6);
    expect(buildingsInTheWay(mill, new Vector3(404, 12, 1184), corner, out)).toBe(1);
    expect(buildingsInTheWay(mill, new Vector3(424, 12, 1204), corner, out)).toBe(0);
  });

  it('eases in and out and frees its slot', () => {
    const slots = Array.from({ length: TOWN_FADE_SLOTS }, () => new Vector3());
    const fade = new BuildingFade(boxes, slots);
    const [camera, focus] = [new Vector3(100, 10, 80), new Vector3(100, 0, 106)];
    fade.update(camera, focus, 0.05, true);
    const slot = slots.find((s) => s.x === 1) as Vector3;
    expect(slot.y).toBeGreaterThan(0);
    expect(slot.y).toBeLessThan(1);
    for (let i = 0; i < 10; i++) fade.update(camera, focus, 0.05, true);
    expect(slot.y).toBe(1);
    for (let i = 0; i < 10; i++) fade.update(camera, focus, 0.05, false);
    expect(slots.every((s) => s.x === 0 && s.y === 0)).toBe(true);
  });
});

describe('M6.3 town kit: the gates stay gates', () => {
  // The passage of Severní brána: 8 m clear, towers at 6 m beside its middle.
  const gate: MapProp = {
    model: 'town_gate',
    x: 520,
    z: 1232,
    rot: Math.PI,
    scale: 1,
    width: 10,
    depth: 4,
    height: 9,
  };
  const box = fadeBoxOf(only(gate), 0);
  const out = new Int32Array(TOWN_FADE_SLOTS);
  /** The camera `distance` m behind the character at a tilt (degrees), looking along ±z. */
  const camera = (focus: Vector3, tilt: number, side: 1 | -1, distance = 16) => {
    const t = (tilt * Math.PI) / 180;
    return new Vector3(
      focus.x,
      focus.y + 1 + Math.sin(t) * distance,
      focus.z + side * Math.cos(t) * distance,
    );
  };

  it('gives every part of a gate one owner, and the walls beside it an end of their own', () => {
    for (const far of [false, true]) {
      const plan = only(gate);
      const { w, moving } = build(plan, far);
      for (const writer of [w, moving]) {
        if (!writer) continue;
        const owners = new Set(writer.data.filter((_, i) => i % 4 === 2));
        expect(owners).toEqual(new Set([plan.id]));
      }
    }
    const wall = build(only({ ...kitProp('town_wall'), rot: 0 }));
    const ends = [1, -1].map((side) => {
      let count = 0;
      for (let i = 0; i < wall.w.normal.length; i += 3) {
        if ((wall.w.normal[i] as number) * side > 0.99) count++;
      }
      return count;
    });
    expect(Math.min(...ends)).toBeGreaterThanOrEqual(8);
  });

  it('is whole while one looks through its passage at 10, 17 and 35 degrees', () => {
    for (const tilt of [10, 17, 35]) {
      for (const side of [1, -1] as const) {
        const focus = new Vector3(520, 0, 1232);
        expect(buildingsInTheWay([box], camera(focus, tilt, side), focus, out), `${tilt}`).toBe(0);
      }
    }
    // Steeply from above the storey is in the way.
    const focus = new Vector3(520, 0, 1232);
    expect(buildingsInTheWay([box], camera(focus, 60, 1), focus, out)).toBe(1);
  });

  it('keeps its towers up to three metres, unless a stump itself hides the character', () => {
    const inside = new Vector3(520, 0, 1239);
    const over = camera(inside, 35, -1);
    expect(buildingsInTheWay([box], over, inside, out)).toBe(1);
    expect(cutHeight(box, over, inside)).toBe(TOWN_GATE_CUT_M);
    const behind = new Vector3(526, 0, 1235.5);
    const low = camera(behind, 14, -1);
    expect(buildingsInTheWay([box], low, behind, out)).toBe(1);
    expect(cutHeight(box, low, behind)).toBe(TOWN_CUT_M);
  });

  it('drops the room of a house the camera stands in, not of one it looks down on', () => {
    const home = fadeBoxOf(only(house(100, 100)), 0);
    const focus = new Vector3(100, 0, 112);
    expect(cutHeight(home, new Vector3(100, 4, 100), focus)).toBe(0);
    expect(cutHeight(home, new Vector3(100, 4, 94.8), focus)).toBe(0);
    expect(cutHeight(home, new Vector3(100, 14, 98), focus)).toBe(TOWN_CUT_M);
    expect(cutHeight(home, new Vector3(100, 4, 90), focus)).toBe(TOWN_CUT_M);
    // The cut moves, it does not jump.
    const slots = Array.from({ length: TOWN_FADE_SLOTS }, () => new Vector3());
    const fade = new BuildingFade([home], slots);
    for (let i = 0; i < 10; i++) fade.update(new Vector3(100, 14, 98), focus, 0.05, true);
    expect(slots[0]!.z).toBe(TOWN_CUT_M);
    fade.update(new Vector3(100, 4, 100), focus, 0.05, true);
    expect(slots[0]!.z).toBeLessThan(TOWN_CUT_M);
    expect(slots[0]!.z).toBeGreaterThan(0);
  });
});

describe('M6.3 town kit: material and textures', () => {
  it('finds every shader chunk it patches', () => {
    const material = createTownMaterial({
      uniforms: createTownUniforms(),
      atmosphere: fakeAtmosphereUniforms(),
    });
    const vertex = ['#include <common>', '#include <project_vertex>'];
    const fragment = [
      '#include <common>',
      '#include <map_fragment>',
      '#include <normal_fragment_maps>',
      '#include <emissivemap_fragment>',
    ];
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: vertex.join('\n'),
      fragmentShader: fragment.join('\n'),
    };
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('vTownPos = ');
    for (const mark of [
      'uniform float townNight',
      'diffuseColor.rgb = pow',
      'TOWN_RICH',
      'townBounce * townSun',
    ]) {
      expect(shader.fragmentShader).toContain(mark);
    }
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>');
    expect(shader.uniforms.townFade).toBeDefined();
  });

  it('switches its level by defines and stays flat without textures', () => {
    const material = createTownMaterial({
      uniforms: createTownUniforms(),
      atmosphere: fakeAtmosphereUniforms(),
    });
    const version = material.version;
    setTownMaterialDetail(material, 'low', true);
    expect(material.defines).toEqual({});
    expect(material.version).toBe(version);
    setTownMaterialDetail(material, 'high', false);
    expect(material.defines).toEqual({});
    setTownMaterialDetail(material, 'medium', true);
    expect(Object.keys(material.defines ?? {})).toEqual(['TOWN_TEXTURED']);
    setTownMaterialDetail(material, 'high', true);
    expect(Object.keys(material.defines ?? {})).toEqual(['TOWN_TEXTURED', 'TOWN_RICH']);
    expect(material.version).toBeGreaterThan(version);
  });

  it('tells dusk, midnight and dawn apart by the key light', () => {
    const sun = new Color(2, 1.4, 0.8);
    const moon = new Color(0.4, 0.5, 0.9);
    expect(nightProgress(new Vector3(-1, 0.1, 0), sun)).toBe(0);
    expect(nightProgress(new Vector3(1, 0.1, 0), sun)).toBe(1);
    expect(nightProgress(new Vector3(0, 0.87, 0.5), moon)).toBeCloseTo(0.5, 5);
    expect(nightProgress(new Vector3(0.7, 0.6, 0.35), moon)).toBeLessThan(0.5);
    expect(nightProgress(new Vector3(-0.7, 0.6, 0.35), moon)).toBeGreaterThan(0.5);
  });

  it('makes layers whose mean is neutral, so the tint alone decides the colour', () => {
    const noisy = (seed: number): Pixels => ({
      width: 64,
      height: 64,
      data: new Uint8Array(64 * 64 * 4).map((_, i) => 60 + ((i * (seed + 37)) % 90)),
    });
    const sources: TownSources = {
      plaster: noisy(1),
      wood: noisy(2),
      tiles: noisy(3),
      trim: noisy(4),
      stone: noisy(5),
      paving: noisy(6),
    };
    const size = 32;
    const data = new Uint8Array(townLayerBytes(size));
    TOWN_LAYERS.forEach((name) => writeTownLayer(data, name, sources, size));
    TOWN_LAYERS.forEach((name, layer) => {
      let sum = 0;
      for (let i = 0; i < size * size; i++)
        sum += data[(layer * size * size + i) * 4 + 1] as number;
      expect(sum / (size * size), name).toBeGreaterThan(110);
      expect(sum / (size * size), name).toBeLessThan(140);
    });
    const again = new Uint8Array(townLayerBytes(size));
    TOWN_LAYERS.forEach((name) => writeTownLayer(again, name, sources, size));
    expect(again).toEqual(data);
  });
});

describe('M6.3 town layer', () => {
  const props = [
    ...Array.from({ length: 6 }, (_, i) => house(20 + i * 30, 20)),
    { ...kitProp('town_gate'), x: 20, z: 60 },
  ];
  const context = (assets: TownContext['assets'] = null): TownContext => ({
    scene: { props } as unknown as TownContext['scene'],
    sectors: planTownSectors(props),
    heightAt: () => 1,
    waterLevelAt: () => NaN,
    uniforms: fakeAtmosphereUniforms(),
    assets,
  });
  const quality = (extra: Partial<RenderQuality> = {}): RenderQuality => ({
    ...DEFAULT_RENDER_QUALITY,
    ...extra,
  });
  const LOW = quality({ terrain: 'flat', propModels: false, postProcessing: 'none' });
  const MEDIUM = quality({ postProcessing: 'fxaa' });
  const camera = new Vector3(20, 10, 30);
  const focus = new Vector3(20, 1, 24);
  const finish = (part: ReturnType<typeof createTownLayer>) => {
    for (let i = 0; i < 200 && part.pendingWork() > 0; i++) part.updateView(camera, focus);
    part.updateView(camera, focus);
  };
  const shown = (part: ReturnType<typeof createTownLayer>) =>
    part.group.children.filter((c): c is Mesh => c instanceof Mesh && c.visible).map((c) => c.name);

  it('shows nothing until the whole town is built', () => {
    const part = createTownLayer(context());
    part.setQuality(quality());
    expect(part.pendingWork()).toBeGreaterThan(0);
    expect(part.group.visible).toBe(false);
    finish(part);
    expect(part.pendingWork()).toBe(0);
    expect(part.group.visible).toBe(true);
    part.dispose();
  });

  it('draws one version of every sector: details near, the far one far away and on low', () => {
    const part = createTownLayer(context());
    part.setQuality(quality());
    finish(part);
    const sectors = planTownSectors(props).length;
    expect(shown(part).filter((n) => n.includes(':far:'))).toHaveLength(0);
    expect(shown(part)).toHaveLength(sectors + 1);
    part.updateView(new Vector3(2000, 10, 30), focus);
    expect(shown(part).filter((n) => n.includes(':far:'))).toHaveLength(sectors);
    part.setQuality(LOW);
    part.updateView(camera, focus);
    expect(shown(part).filter((n) => n.includes(':far:'))).toHaveLength(sectors);
    part.dispose();
  });

  it('casts shadows only near the character on medium', () => {
    const part = createTownLayer(context());
    part.setQuality(MEDIUM);
    finish(part);
    const casting = part.group.children.filter((c) => c.visible && c.castShadow).length;
    expect(casting).toBeGreaterThan(0);
    expect(casting).toBeLessThan(planTownSectors(props).length);
    part.dispose();
  });

  it('falls back to flat colours when the textures cannot be read', async () => {
    const texture = () => Promise.reject(new Error('404'));
    const part = createTownLayer(
      context({ registry: { texture }, visuals: {} } as unknown as NonNullable<
        TownContext['assets']
      >),
    );
    part.setQuality(quality());
    const waiting = part.pendingWork();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(part.pendingWork()).toBeLessThan(waiting);
    finish(part);
    expect(part.group.visible).toBe(true);
    part.dispose();
  });

  it('frees its geometry', () => {
    const part = createTownLayer(context());
    part.setQuality(quality());
    finish(part);
    let disposed = 0;
    const meshes = part.group.children.filter((c): c is Mesh => c instanceof Mesh);
    for (const mesh of meshes) mesh.geometry.addEventListener('dispose', () => disposed++);
    part.dispose();
    expect(disposed).toBe(meshes.length);
  });
});
