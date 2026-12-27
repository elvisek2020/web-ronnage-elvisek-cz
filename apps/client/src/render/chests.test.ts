/** M6.5 (ADR 0083): the chest beside every keeper, on every preset, and its place on the real map. */
import { existsSync, readFileSync } from 'node:fs';
import {
  npcGuideOf,
  type NpcGuideEntry,
  type NpcGuideSource,
  type WalkPlan,
} from '@ronnage/content-schema';
import { collisionGridFromRuns } from '@ronnage/shared';
import {
  BoxGeometry,
  BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Scene,
  type Object3D,
} from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { totemsOf } from '../fame/totems';
import { installFakeDocument, type FakeElement } from '../ui/admin/test-dom';
import type { AssetRegistry, LoadedModel } from './assets/asset-registry';
import { Chests, plainChest } from './chests';
import {
  LABEL_NO_ROOM_CLASS,
  LABEL_UNDER_HUD_CLASS,
  type NameplateRef,
} from './nameplate-declutter';
import {
  blockedAt,
  buildKit,
  chestPlace,
  freePieces,
  KIT_PIECES,
  kitPieces,
  piecePlace,
} from './npc-kits';
import { LANTERN_PLACES } from './npcs';
import { PICK_IDS } from './pick-ids';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from './render-quality';

const LOW: RenderQuality = { ...DEFAULT_RENDER_QUALITY, models: false, shadows: false };
const HIGH = DEFAULT_RENDER_QUALITY;
type Keeper = Pick<NpcGuideEntry, 'id' | 'x' | 'z' | 'heading' | 'kit' | 'chest'>;
const person = (id: string, x: number, chest = true): Keeper => ({
  id: `npc.${id}`,
  x,
  z: 10,
  heading: 0,
  kit: 'none',
  ...(chest && { chest: true as const }),
});
const PEOPLE = [person('hedvika', 10), person('radim', 14, false), person('vit', 300)];

/** Two triangles: brown wood and grey metal. */
function model(): LoadedModel {
  const geometry = new BoxGeometry(1, 1, 1);
  const count = geometry.getAttribute('position').count;
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) color.set(i < 12 ? [0.3, 0.15, 0.05] : [0.3, 0.3, 0.3], i * 3);
  geometry.setAttribute('color', new BufferAttribute(color, 3));
  const scene = new Group();
  scene.add(new Mesh(geometry, new MeshBasicMaterial()));
  return { scene } as unknown as LoadedModel;
}

describe('the chests of the keepers', () => {
  let scene: Scene;
  const flat = () => 2;
  const meshOf = (id: string) => scene.getObjectByName(`chest:npc.${id}`) as Mesh;
  const plateOf = (id: string) =>
    scene.getObjectByName(`chest-plate:npc.${id}`) as Object3D & { element: FakeElement };
  function create(quality: RenderQuality, load: () => Promise<LoadedModel>) {
    const chests = new Chests({ scene, t: (key) => key, quality: () => quality }, {
      model: load,
    } as unknown as AssetRegistry);
    chests.setKeepers(PEOPLE);
    return chests;
  }
  const near = { heightAt: flat, self: { x: 10, z: 12 }, focus: { x: 10, z: 12 } };

  beforeEach(() => {
    installFakeDocument();
    scene = new Scene();
  });
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  it('stands beside its keeper on low without any file, with a plate and a volume of its own', () => {
    const chests = create(LOW, () => Promise.reject(new Error('nothing is asked for')));
    chests.update(near);
    const { x, z } = chestPlace(PEOPLE[0]!);
    expect(Math.hypot(x - 10, z - 10)).toBeCloseTo(1.35, 1);
    expect([meshOf('hedvika').visible, meshOf('vit').visible, meshOf('radim')]).toEqual([
      true,
      false,
      undefined,
    ]);
    expect(meshOf('hedvika').position.toArray()).toEqual([x, 2, z]);
    const [volume, ...more] = [...chests.picks.candidates()];
    expect([volume?.id, more.length]).toEqual([PICK_IDS.chest.id(0), 0]);
    expect([chests.keeperOf(-100), chests.keeperOf(-101), chests.keeperOf(-102)]).toEqual([
      'npc.hedvika',
      'npc.vit',
      null,
    ]);
    expect(chests.keeperOf(PICK_IDS.person.id(0))).toBeNull();
    const plates: NameplateRef[] = [];
    chests.collectPlates(plates);
    expect(plates.map(({ id }) => id)).toEqual([PICK_IDS.chest.id(0)]);
    expect(plateOf('hedvika').element.textContent).toContain('ui.chest.place');
    expect(chests.loadingNear(10, 10, 60)).toBe(0);
  });

  it('with models nothing stands in for the one on its way; when it fails the plain chest does', async () => {
    const file = Promise.withResolvers<LoadedModel>();
    const chests = create(HIGH, () => file.promise);
    chests.update(near);
    expect([meshOf('hedvika').visible, chests.loadingNear(10, 10, 60)]).toEqual([false, 1]);
    expect(chests.loadingNear(200, 10, 60)).toBe(0);
    expect([...chests.picks.candidates()]).toEqual([]);
    file.resolve(model());
    await file.promise;
    await new Promise((done) => setTimeout(done));
    chests.update(near);
    expect([meshOf('hedvika').visible, chests.loadingNear(10, 10, 60)]).toEqual([true, 0]);
    // Wood stays brown, the metal is blue.
    const color = meshOf('hedvika').geometry.getAttribute('color');
    const kinds = Array.from({ length: color.count }, (_, i) => color.getX(i) > color.getZ(i));
    expect([kinds.includes(true), kinds.includes(false)]).toEqual([true, true]);

    // Another preset while it is there, and back.
    const loaded = meshOf('hedvika').geometry;
    chests.applyQuality(LOW);
    expect(meshOf('hedvika').geometry).not.toBe(loaded);
    chests.applyQuality(HIGH);
    expect(meshOf('hedvika').geometry).toBe(loaded);
    chests.dispose();
    expect(scene.children).toEqual([]);

    const broken = create(HIGH, () => Promise.reject(new Error('404')));
    broken.update(near);
    await new Promise((done) => setTimeout(done));
    broken.update(near);
    expect([meshOf('hedvika').visible, broken.loadingNear(10, 10, 60)]).toEqual([true, 0]);
    broken.dispose();
  });

  it('comes and goes with a margin, the plate goes with a window and with the room', () => {
    const chests = create(LOW, () => Promise.reject(new Error('none')));
    const from = (distance: number) => {
      const at = { x: 10 + distance, z: 10 };
      chests.update({ heightAt: flat, self: at, focus: at });
      return [meshOf('hedvika').visible, plateOf('hedvika').visible];
    };
    expect([from(84), from(70), from(84), from(95), from(20)]).toEqual([
      [false, false],
      [true, false],
      [true, false],
      [false, false],
      [true, true],
    ]);
    chests.setPlatesHidden(true);
    expect(from(20)).toEqual([true, false]);
    chests.setPlatesHidden(false);
    chests.update({ ...near, self: null });
    expect(plateOf('hedvika').visible).toBe(false);
    from(5);
    chests.picks.setHovered(PICK_IDS.chest.id(0));
    expect(plateOf('hedvika').element.classList.contains('npc-plate--hover')).toBe(true);
    chests.leave();
    expect([meshOf('hedvika').visible, plateOf('hedvika').visible]).toEqual([false, false]);
    expect(plateOf('hedvika').element.classList.contains('npc-plate--hover')).toBe(false);
  });

  it('a plate that is not drawn, under the HUD or without room, takes no click', () => {
    const chests = create(LOW, () => Promise.reject(new Error('none')));
    chests.update(near);
    const element = plateOf('hedvika').element as FakeElement & Partial<HTMLElement>;
    Object.assign(element, {
      isConnected: true,
      getBoundingClientRect: () => ({ left: 0, right: 100, top: 0, bottom: 30 }),
    });
    const id = PICK_IDS.chest.id(0);
    expect(chests.picks.plateAt?.(50, 10)).toBe(id);
    for (const gone of [LABEL_UNDER_HUD_CLASS, LABEL_NO_ROOM_CLASS]) {
      element.classList.add(gone);
      expect(chests.picks.plateAt?.(50, 10)).toBeNull();
      element.classList.remove(gone);
    }
    expect(chests.picks.plateAt?.(50, 10)).toBe(id);
  });

  it('the sack of the wagon makes room for it, everything else of a workplace stays', () => {
    const place = { x: 0, z: 0, heading: 0, kit: 'wagon' as const };
    const free = () => false;
    for (const mirrored of [false, true]) {
      const at = { ...place, heading: mirrored ? -2 : 1 };
      const pieces = kitPieces('wagon', mirrored);
      const assets = freePieces(pieces, { ...at, chest: true }, free).map(({ asset }) => asset);
      expect(assets).not.toContain('asset.kit_bag');
      expect(assets).toHaveLength(KIT_PIECES.wagon.length);
      expect(freePieces(pieces, at, free)).toHaveLength(KIT_PIECES.wagon.length);
    }
  });

  it('a workplace never asks for a model of the room it keeps', async () => {
    const asked: string[] = [];
    const registry = {
      model: (id: string) => {
        asked.push(id);
        return Promise.reject(new Error('none'));
      },
    } as unknown as AssetRegistry;
    await buildKit(
      'wagon',
      { x: 0, z: 0, heading: 0, chest: true, kit: 'wagon' },
      registry,
      flat,
      () => false,
    );
    expect(asked.filter((id) => !id.startsWith('asset.'))).toEqual([]);
    expect(asked.length).toBeGreaterThan(2);
  });

  it('the plain chest is as big as the model', () => {
    const geometry = plainChest();
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    expect(max.x - min.x).toBeCloseTo(1.1, 1);
    expect(max.y).toBeGreaterThan(0.6);
    expect(max.y).toBeLessThan(0.8);
    expect(min.y).toBeCloseTo(0, 2);
  });
});

const BUNDLE_URL = new URL('../../../../content/dist/content.bundle.json', import.meta.url);

describe.skipIf(!existsSync(BUNDLE_URL))('chests on the real map', () => {
  type Bundle = NpcGuideSource & {
    walks: Record<string, WalkPlan>;
    visuals: { world: { townsfolk: { id: string; x: number; z: number }[] } };
    maps: Record<
      string,
      {
        nav: { cols: number; rows: number; cell_size_m: number; blocked_runs: number[] };
        props: Parameters<typeof totemsOf>[0];
      }
    >;
  };
  const bundle = JSON.parse(readFileSync(BUNDLE_URL, 'utf8')) as Bundle;
  const { nav, props } = bundle.maps['map.greenhollow']!;
  const blocked = blockedAt(
    collisionGridFromRuns(nav.cols, nav.rows, nav.cell_size_m, nav.blocked_runs),
  );
  const people = npcGuideOf(bundle).zones['zone.greenhollow']!;
  const keepers = people.filter(({ chest }) => chest);

  it('all eleven stand on free ground, off everybody, off the workplaces and the totems', () => {
    expect(keepers).toHaveLength(11); // P1: Čeněk of Brodec
    for (const keeper of keepers) {
      const at = chestPlace(keeper);
      for (const [x, z] of [
        [0, 0],
        [0.5, 0],
        [-0.5, 0],
        [0, 0.3],
        [0, -0.3],
      ] as const) {
        const corner = piecePlace({ ...at, heading: keeper.heading }, { x, z });
        expect(blocked(corner.x, corner.z), `${keeper.id} ${x} ${z}`).toBe(false);
      }
      const gap = (other: { x: number; z: number }) => Math.hypot(other.x - at.x, other.z - at.z);
      for (const other of people)
        expect(gap(other), `${keeper.id} ${other.id}`).toBeGreaterThan(1.2);
      for (const totem of totemsOf(props)) expect(gap(totem), keeper.id).toBeGreaterThan(1.5);
      if (keeper.kit === 'none') {
        // The lantern on a post beside somebody without a workplace takes the first free place (`npcs.ts`).
        const post = LANTERN_PLACES.map(({ x, z }) =>
          piecePlace(keeper, { x: -at.side * x, z }),
        ).find(({ x, z }) => !blocked(x, z));
        expect(post && gap(post), keeper.id).toBeGreaterThan(1);
        continue;
      }
      const standing = freePieces(kitPieces(keeper.kit, at.side > 0), keeper, blocked).filter(
        ({ y, asset }) => y === undefined && asset.startsWith('asset.'),
      );
      for (const piece of standing)
        expect(gap(piecePlace(keeper, piece)), `${keeper.id} ${piece.asset}`).toBeGreaterThan(0.79);
    }
  });

  it('out of the way of who walks (M6.5): no road over it, no stop and no seller at it, no plate at the next one', () => {
    const { townsfolk } = bundle.visuals.world;
    const plans = Object.entries(bundle.walks);
    expect([plans.length, townsfolk.length > 0]).toEqual([5, true]);
    for (const keeper of keepers) {
      const at = chestPlace(keeper);
      const gap = (other: { x: number; z: number }) => Math.hypot(other.x - at.x, other.z - at.z);
      const beside = (from: readonly number[], to: readonly number[]) => {
        const [x = 0, z = 0] = from;
        const [dx, dz] = [(to[0] ?? 0) - x, (to[1] ?? 0) - z];
        const part = ((at.x - x) * dx + (at.z - z) * dz) / (dx * dx + dz * dz || 1);
        const t = Math.min(1, Math.max(0, part));
        return gap({ x: x + dx * t, z: z + dz * t });
      };
      for (const [who, { legs, stops }] of plans) {
        // Half of the chest (0.55 m), half of a walker, and the bow round a player in the way.
        for (const { path } of legs)
          for (const [i, point] of path.slice(1).entries())
            expect(beside(path[i]!, point), `${keeper.id} road of ${who}`).toBeGreaterThan(1.6);
        for (const stop of stops)
          expect(gap(stop), `${keeper.id} ${who} at ${stop.id}`).toBeGreaterThan(8);
      }
      for (const seller of townsfolk)
        expect(gap(seller), `${keeper.id} ${seller.id}`).toBeGreaterThan(8);
      // From here on two plates do not touch at the default camera (`town-people.test.ts`).
      for (const other of people)
        if (other.id !== keeper.id)
          expect(gap(other), `${keeper.id} ${other.id}`).toBeGreaterThan(8);
    }
  });
});
