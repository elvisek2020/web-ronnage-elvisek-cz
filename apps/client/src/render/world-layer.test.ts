/** M4.20: what a feature adds to the 3D world is asked like the figures of the view itself (docs/modules/client-host.md). */
import type { ZoneScene } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { qualityProfile } from '../settings/quality';
import type { PickCandidate } from '../util/targeting';
import type { NameplateRef } from './nameplate-declutter';
import {
  WorldLayers,
  type LayerContext,
  type LayerFrame,
  type LayerPicks,
  type PickRank,
  type WorldLayer,
} from './world-layer';

const candidate = (id: number): PickCandidate => ({ id, x: 0, y: 0, z: 0, radius: 1, height: 1 });
const plate = (id: number) => ({ id }) as NameplateRef;

/** A layer with every hook; `own` = the ids of its two things. */
function full(id: string, rank: PickRank, own: readonly number[]) {
  const hovered = vi.fn<LayerPicks['setHovered']>();
  const hooks = {
    update: vi.fn<WorldLayer['update']>(),
    setPlatesHidden: vi.fn<NonNullable<WorldLayer['setPlatesHidden']>>(),
    setScene: vi.fn<NonNullable<WorldLayer['setScene']>>(),
    applyQuality: vi.fn<NonNullable<WorldLayer['applyQuality']>>(),
    leave: vi.fn<WorldLayer['leave']>(),
    dispose: vi.fn<WorldLayer['dispose']>(),
  };
  const layer: WorldLayer = {
    id,
    ...hooks,
    picks: {
      rank,
      candidates: () => own.map(candidate),
      // The plate of the first thing lies at x = its number.
      plateAt: (x) => (x === -own[0]! ? own[0]! : null),
      setHovered: hovered,
    },
    collectPlates: (out) => void out.push(...own.map(plate)),
    loadingNear: (_x, _z, radiusM) => (radiusM > 50 ? own.length : 0),
  };
  return { layer, hovered, ...hooks };
}

function setup() {
  const ctx: LayerContext = {
    scene: new Scene(),
    t: (key) => key,
    container: {} as HTMLElement,
    quality: () => qualityProfile('high'),
  };
  const layers = new WorldLayers(ctx);
  const chests = full('chests', 'object', [-100, -101]);
  const totems = full('totems', 'last', [-300]);
  /** A layer that only draws. */
  const bare = { id: 'bare', update: vi.fn(), leave: vi.fn(), dispose: vi.fn() };
  return { ctx, layers, chests, totems, bare };
}
const ids = (all: Iterable<{ id: number }>) => [...all].map(({ id }) => id);
const SCENE = { id: 'map.a' } as unknown as ZoneScene;
const GRID = { cols: 2 } as CollisionGrid;

describe('WorldLayers', () => {
  it('gives a layer the world it is drawn in and hands it back to its feature', () => {
    const { ctx, layers, totems } = setup();
    const create = vi.fn((_: LayerContext) => totems.layer);
    expect(layers.add(create)).toBe(totems.layer);
    expect(create).toHaveBeenCalledExactlyOnceWith(ctx);
    // Nothing is known of the zone yet.
    expect(totems.setScene).not.toHaveBeenCalled();
  });

  it('asks each thing at its rank: volumes, plates, the pointer', () => {
    const { layers, chests, totems, bare } = setup();
    for (const { layer } of [totems, chests, { layer: bare }]) layers.add(() => layer);
    expect(ids(layers.candidates('object'))).toEqual([-100, -101]);
    expect(ids(layers.candidates('last'))).toEqual([-300]);
    expect(layers.plateAt('object', 100, 0)).toBe(-100);
    expect(layers.plateAt('last', 100, 0)).toBeNull();
    expect(layers.plateAt('last', 300, 0)).toBe(-300);
    layers.setHovered(-300);
    expect(chests.hovered).toHaveBeenLastCalledWith(-300);
    expect(totems.hovered).toHaveBeenLastCalledWith(-300);
    layers.setHovered(null);
    expect(totems.hovered).toHaveBeenLastCalledWith(null);
  });

  it('tells every layer what the view tells its figures; one that only draws is fine', () => {
    const { layers, chests, totems, bare } = setup();
    for (const { layer } of [chests, totems, { layer: bare }]) layers.add(() => layer);
    const frame: LayerFrame = {
      dtS: 0.1,
      nowMs: 1,
      heightAt: () => 0,
      self: null,
      focus: { x: 1, z: 2 },
      keyText: () => 'F',
    };
    layers.update(frame);
    layers.setPlatesHidden(true);
    layers.setScene(SCENE, GRID);
    layers.applyQuality(qualityProfile('low'));
    layers.leave();
    for (const it of [chests, totems]) {
      expect(it.update).toHaveBeenCalledExactlyOnceWith(frame);
      expect(it.setPlatesHidden).toHaveBeenCalledExactlyOnceWith(true);
      expect(it.setScene).toHaveBeenCalledExactlyOnceWith(SCENE, GRID);
      expect(it.applyQuality).toHaveBeenCalledExactlyOnceWith(qualityProfile('low'));
      expect(it.leave).toHaveBeenCalledOnce();
      expect(it.dispose).not.toHaveBeenCalled();
    }
    expect(bare.update).toHaveBeenCalledOnce();
    expect(bare.leave).toHaveBeenCalledOnce();
    const plates: NameplateRef[] = [];
    layers.collectPlates(plates);
    expect(ids(plates)).toEqual([-100, -101, -300]);
    expect(layers.loadingNear(0, 0, 60)).toBe(3);
    expect(layers.loadingNear(0, 0, 10)).toBe(0);
  });

  it('a layer that comes late gets the map at once, also the news that there is none', () => {
    const { layers, chests, totems } = setup();
    layers.setScene(SCENE, GRID);
    layers.add(() => chests.layer);
    expect(chests.setScene).toHaveBeenCalledExactlyOnceWith(SCENE, GRID);
    layers.setScene(null, null);
    layers.add(() => totems.layer);
    expect(totems.setScene).toHaveBeenCalledExactlyOnceWith(null, null);
  });

  it('one that throws is taken down and reported once, the picture and the others go on (M6.5)', () => {
    const { ctx, chests, totems } = setup();
    const failed = vi.fn<(error: Error) => void>();
    const layers = new WorldLayers(ctx, failed);
    const frame = { dtS: 0.1 } as LayerFrame;
    chests.update.mockImplementation(() => {
      throw new Error('no lid');
    });
    for (const { layer } of [chests, totems]) layers.add(() => layer);
    layers.update(frame);
    layers.update(frame);
    expect(chests.update).toHaveBeenCalledOnce();
    expect(chests.dispose).toHaveBeenCalledOnce();
    expect(totems.update).toHaveBeenCalledTimes(2);
    expect(failed.mock.calls.map(([error]) => error.message)).toEqual([
      'layer "chests" failed: Error: no lid',
    ]);
    expect(ids(layers.candidates('object'))).toEqual([]);
    // Its feature leaves the world later and takes it down as ever.
    layers.remove(chests.layer);
    expect(chests.dispose).toHaveBeenCalledOnce();
  });

  it.each<[string, (layers: WorldLayers) => unknown, unknown]>([
    ['candidates', (layers) => ids(layers.candidates('object')), [-101]],
    ['plateAt', (layers) => layers.plateAt('object', 101, 0), -101],
    ['setHovered', (layers) => layers.setHovered(-100), undefined],
    ['loadingNear', (layers) => layers.loadingNear(0, 0, 60), 1],
    ['collectPlates', (layers) => layers.collectPlates([]), undefined],
    ['setPlatesHidden', (layers) => layers.setPlatesHidden(true), undefined],
    ['setScene', (layers) => layers.setScene(SCENE, GRID), undefined],
    ['applyQuality', (layers) => layers.applyQuality(qualityProfile('low')), undefined],
    ['leave', (layers) => layers.leave(), undefined],
    ['dispose', (layers) => layers.dispose(), undefined],
  ])('also when it throws in %s, even if it cannot be taken down', (hook, ask, answer) => {
    const failed = vi.fn();
    const layers = new WorldLayers(setup().ctx, failed);
    const broken = (): never => {
      throw new Error('broken');
    };
    const bad = full('bad', 'object', [-100]).layer;
    const picks = { ...bad.picks!, ...(hook in bad.picks! && { [hook]: broken }) };
    const good = full('good', 'object', [-101]);
    layers.add(() => ({
      ...bad,
      picks,
      ...(!(hook in picks) && { [hook]: broken }),
      dispose: broken,
    }));
    layers.add(() => good.layer);
    expect(ask(layers)).toEqual(answer);
    expect(failed).toHaveBeenCalledOnce();
    layers.leave();
    expect(failed).toHaveBeenCalledOnce();
    expect(good.leave).toHaveBeenCalledTimes(hook === 'leave' ? 2 : hook === 'dispose' ? 0 : 1);
  });

  it('takes a layer down once; the next visit may bring it again, but never two at a time', () => {
    const { layers, totems, chests } = setup();
    layers.add(() => totems.layer);
    layers.add(() => chests.layer);
    const again = full('totems', 'last', [-300]);
    expect(() => layers.add(() => again.layer)).toThrow('layer "totems" is in the world twice');
    expect(again.dispose).toHaveBeenCalledOnce();
    layers.remove(totems.layer);
    layers.remove(totems.layer);
    expect(totems.dispose).toHaveBeenCalledOnce();
    expect(ids(layers.candidates('last'))).toEqual([]);
    layers.add(() => full('totems', 'last', [-300]).layer);
    expect(ids(layers.candidates('last'))).toEqual([-300]);
    layers.dispose();
    expect(chests.dispose).toHaveBeenCalledOnce();
    expect(ids(layers.candidates('object'))).toEqual([]);
  });
});
