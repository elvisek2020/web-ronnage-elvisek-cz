/** ADR 0065: the drawn totem fits its cells, its look and its lights follow distance and quality, the plate the key. */
import { existsSync, readFileSync } from 'node:fs';
import type { MapProp, ZoneScene } from '@ronnage/content-schema';
import { collisionGridFromRuns } from '@ronnage/shared';
import { Scene, Vector3, type BufferGeometry, type Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { qualityProfile } from '../settings/quality';
import { installFakeDocument, type FakeElement } from '../ui/admin/test-dom';
import { NAMEPLATE_MAX_DISTANCE_M, pickEntity } from '../util/targeting';
import { createFameTotems, totemGeometry, TOTEM_TOP_M } from './fame-totems';
import type { NameplateRef } from './nameplate-declutter';
import { DEFAULT_PROP_SIZE } from './props';
import { TotemPlates } from './totem-plates';
import { PICK_IDS } from './pick-ids';

const PROP: MapProp = { model: 'fame_totem', x: 74, z: 143, rot: -2.16, scale: 1 };
const BUNDLE_URL = new URL('../../../../content/dist/content.bundle.json', import.meta.url);
const KNEE_M = 0.35;
const HEAD_M = 1.8;

const reachOf = (geometry: BufferGeometry, from: number, to: number) => {
  const p = geometry.getAttribute('position');
  let reach = 0;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < from || y > to) continue;
    reach = Math.max(reach, Math.abs(p.getX(i) - PROP.x), Math.abs(p.getZ(i) - PROP.z));
  }
  return reach;
};

describe('the drawn totem', () => {
  it('stands within the cells it closes and is as tall as the map says', () => {
    const straight = { ...PROP, rot: 0 };
    for (const look of ['near', 'far'] as const) {
      const geometry = totemGeometry(straight, 0, look);
      // One metre square is closed; the leaves of the wreaths may reach a hand over it.
      expect(reachOf(geometry, KNEE_M, HEAD_M), look).toBeLessThan(0.5);
      expect(reachOf(geometry, KNEE_M, HEAD_M), look).toBeGreaterThan(0.25);
      geometry.computeBoundingBox();
      const top = geometry.boundingBox!.max.y;
      expect(top).toBeGreaterThan(TOTEM_TOP_M - 0.1);
      expect(top).toBeLessThan(TOTEM_TOP_M + 0.05);
      geometry.dispose();
    }
    expect(TOTEM_TOP_M).toBe(DEFAULT_PROP_SIZE.fame_totem.height);
  });

  it('shows all three wreaths, their places and a leaf from every side', () => {
    const straight = { ...PROP, rot: 0 };
    /** Drawn width (m) seen from a direction, of the vertices in a height band that lie on that side. */
    const widthFrom = (geometry: BufferGeometry, yaw: number, low: number, high: number) => {
      const p = geometry.getAttribute('position');
      const reach: number[] = [];
      for (let i = 0; i < p.count; i++) {
        const [x, z] = [p.getX(i) - PROP.x, p.getZ(i) - PROP.z];
        const out = x * Math.sin(yaw) + z * Math.cos(yaw);
        if (p.getY(i) >= low && p.getY(i) <= high && out >= -0.04)
          reach.push(x * Math.cos(yaw) - z * Math.sin(yaw));
      }
      return Math.max(...reach) - Math.min(...reach);
    };
    for (const look of ['near', 'far'] as const) {
      const geometry = totemGeometry(straight, 0, look);
      const front = [0.95, 1.68, 2.45].map((y) => widthFrom(geometry, 0, y - 0.1, y + 0.1));
      for (const yaw of [Math.PI / 2, Math.PI, -Math.PI / 2]) {
        for (const [i, y] of [0.95, 1.68, 2.45].entries())
          expect(widthFrom(geometry, yaw, y - 0.1, y + 0.1), `${look} ${yaw}`).toBeCloseTo(
            front[i]!,
            2,
          );
        // The linden leaf is half a metre wide, no stick of 6 cm.
        expect(widthFrom(geometry, yaw, 3.3, 3.75), `${look} ${yaw}`).toBeGreaterThan(0.45);
      }
      geometry.dispose();
    }
  });

  it('is cheap: a few thousand triangles close up, about a thousand from afar and on low', () => {
    const triangles = (look: 'near' | 'far') => totemGeometry(PROP, 0, look).getIndex()!.count / 3;
    expect(triangles('near')).toBeLessThan(8000);
    expect(triangles('far')).toBeLessThan(1500);
  });

  it('shows the carving near the camera and nothing beyond the view of the preset', () => {
    const uniforms = {
      uTime: { value: 0 },
      uWind: { value: new Vector3() },
      uNightLights: { value: 0 },
    };
    const totems = createFameTotems([PROP, { ...PROP, model: 'well' }], {
      heightAt: () => 2,
      uniforms,
    });
    const visible = (name: string) =>
      totems.group.children.filter((child: Object3D) => child.name === name && child.visible)
        .length;
    const look = (metres: number) =>
      totems.updateView(new Vector3(PROP.x + metres, 5, PROP.z), new Vector3());
    const counts = () => [visible('fame-totem:near'), visible('fame-totem:far')];
    totems.setQuality(qualityProfile('high'));
    look(10);
    expect(counts()).toEqual([1, 0]);
    look(100);
    expect(counts()).toEqual([0, 1]);
    look(2000);
    expect(counts()).toEqual([0, 0]);
    totems.setQuality(qualityProfile('low'));
    look(10);
    expect(counts()).toEqual([0, 1]);
    expect(visible('fame-totems:pools')).toBe(0);
    totems.dispose();
    expect(totems.group.parent).toBeNull();
  });
});

describe('TotemPlates', () => {
  let scene: Scene;
  let plates: TotemPlates;
  /** What the hall of fame says now. */
  let atHand: number | null;
  let fighting: boolean;
  const SECOND = { ...PROP, x: 90 };
  const element = (index: number) =>
    (scene.getObjectByName(`fame-totem:${index}`) as unknown as { element: FakeElement }).element;
  const shown = () => {
    const out: NameplateRef[] = [];
    plates.collectPlates(out);
    return out.map(({ id }) => id);
  };
  beforeEach(() => {
    installFakeDocument();
    scene = new Scene();
    atHand = null;
    fighting = false;
    plates = new TotemPlates(
      { scene, t: (key) => key },
      {
        atHand: () => (atHand === null ? null : (plates.totems[atHand] ?? null)),
        fighting: () => fighting,
      },
    );
    plates.setScene({ props: [PROP, SECOND] });
  });
  afterEach(() => void delete (globalThis as { document?: unknown }).document);

  /** One frame with the own character at `self`. */
  const frame = (self: { x: number; z: number } | null, key: string | null = 'F') =>
    plates.update({ heightAt: () => 0, self, keyText: () => key });

  it('show within the nameplate distance, the key only at the one it opens', () => {
    const self = { x: PROP.x, z: PROP.z };
    atHand = 0;
    frame(self);
    expect(shown()).toEqual([PICK_IDS.totem.id(0), PICK_IDS.totem.id(1)]);
    expect(element(0).textContent).toContain('F');
    expect(element(0).textContent).toContain('ui.fame.title');
    expect(element(1).textContent).not.toContain('F');
    frame({ x: PROP.x - NAMEPLATE_MAX_DISTANCE_M, z: PROP.z });
    expect(shown()).toEqual([PICK_IDS.totem.id(0)]);
    frame(null);
    expect(shown()).toEqual([]);
    plates.setPlatesHidden(true);
    frame(self);
    expect(shown()).toEqual([]);
  });

  it('no name lies over a fight or beside a window, the post keeps its click', () => {
    const self = { x: PROP.x - 2, z: PROP.z };
    const hit = () =>
      pickEntity({ x: 60, y: 1.5, z: PROP.z }, { x: 1, y: 0, z: 0 }, plates.picks.candidates());
    atHand = 0;
    fighting = true;
    frame(self);
    expect(shown()).toEqual([]);
    expect(plates.picks.plateAt?.(0, 0)).toBeNull();
    expect(hit()).toBe(PICK_IDS.totem.id(0));
    fighting = false;
    frame(self);
    expect(shown()).toContain(PICK_IDS.totem.id(0));
    plates.setPlatesHidden(true);
    frame(self);
    expect(shown()).toEqual([]);
    expect(hit()).toBe(PICK_IDS.totem.id(0));
  });

  it('are hit on the post, not beside it, and only near by', () => {
    const at = (y: number, dz: number) =>
      pickEntity({ x: 60, y, z: PROP.z + dz }, { x: 1, y: 0, z: 0 }, plates.picks.candidates());
    expect(at(1.5, 0)).toBeNull();
    frame({ x: 70, z: 143 }, null);
    for (const y of [0.4, 1.5, 2.5, 3.4]) expect(at(y, 0), `${y}`).toBe(PICK_IDS.totem.id(0));
    expect(at(1.5, 0.8)).toBeNull();
    expect(at(4.8, 0)).toBeNull();
    plates.leave();
    expect(at(1.5, 0)).toBeNull();
  });

  it('take a click only after everything of the game, and light up under the pointer', () => {
    expect(plates.picks.rank).toBe('last');
    const lit = () =>
      [0, 1].filter((index) => element(index).classList.contains('npc-plate--hover'));
    plates.picks.setHovered(PICK_IDS.totem.id(1));
    expect(lit()).toEqual([1]);
    // Somebody else's thing: a person.
    plates.picks.setHovered(PICK_IDS.person.id(1));
    expect(lit()).toEqual([]);
  });

  it('go with the map they belong to', () => {
    plates.setScene({ props: [SECOND] });
    expect(plates.totems).toEqual([{ index: 0, x: SECOND.x, z: SECOND.z }]);
    expect(scene.children).toHaveLength(1);
    plates.setScene(null);
    expect(scene.children).toHaveLength(0);
    plates.setScene({ props: [PROP] });
    plates.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

describe.skipIf(!existsSync(BUNDLE_URL))('totems on the real map', () => {
  it('close every cell their drawn body covers', () => {
    const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as {
      maps: Record<
        string,
        ZoneScene & {
          nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
        }
      >;
    };
    const { nav, props } = bundle.maps['map.greenhollow']!;
    const grid = collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs);
    const totems = props.filter(({ model }) => model === 'fame_totem');
    expect(totems.length).toBe(11); // P1: Brodec
    for (const totem of totems) {
      const geometry = totemGeometry(totem, 0.03, 'near');
      const p = geometry.getAttribute('position');
      let open = 0;
      let solid = 0;
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) < KNEE_M || p.getY(i) > HEAD_M) continue;
        solid++;
        const cell = Math.floor(p.getZ(i) * 2) * grid.cols + Math.floor(p.getX(i) * 2);
        if (!grid.blocked[cell]) open++;
      }
      // Tips of the leaves of a wreath that hangs askew to the grid.
      expect(open / solid, `${totem.x}, ${totem.z}`).toBeLessThan(0.03);
      geometry.dispose();
    }
  });
});
