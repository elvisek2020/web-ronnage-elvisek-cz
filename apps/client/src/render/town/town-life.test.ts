import type { MapProp, PropModel, PropStyle, ZoneScene } from '@ronnage/content-schema';
import { BatchedMesh, Vector3, type Mesh, type Points } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { clearNightLightsForTests, nightLightSources } from '../atmosphere/night-lights';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render-quality';
import { fakeAtmosphereUniforms } from '../world/fake-uniforms';
import { gullCount, gullGeometry, GULLS_MAX } from './gulls';
import { beamGeometry, beamStrength, beamYaw, BEAM_TURN_S } from './lighthouse-beam';
import { SMOKE_MAX, smokeCount, smokeShares, type SmokeSource } from './smoke';
import { createTownLife, FAR_M, NEAR_M, sectorGeometry, sectorLook } from './town-life';
import { nearestWater, planReflections, townLightPools, townLightSources } from './town-lights';
import { beaconLamp, smokeSources } from './town-emitters';
import { planTownSectors } from './town-plan';
import type { TownContext, TownPart } from './types';

const prop = (
  model: PropModel,
  x: number,
  z: number,
  style?: PropStyle,
  extra: Partial<MapProp> = {},
): MapProp => ({ model, x, z, rot: 0, scale: 1, ...(style ? { style } : {}), ...extra });

/** A little harbour: the shore is z = 100, the sea south of it at −1 m. */
const PROPS: MapProp[] = [
  prop('town_house', 20, 80, 'plaster', { width: 9, depth: 8, height: 8, storeys: 2 }),
  prop('smithy', 60, 60, undefined, { width: 10, depth: 10, height: 8 }),
  prop('inn', 40, 40, undefined, { width: 14, depth: 14, height: 11 }),
  prop('temple', 10, 30, undefined, { width: 14, depth: 18, height: 15 }),
  prop('lighthouse', 200, 95, undefined, { width: 10, depth: 10, height: 26 }),
  prop('lamp_post', 30, 95),
  prop('lamp_post', 30, 20),
  prop('shop_sign', 44, 47, 'sign_inn'),
  prop('market_stall', 30, 60, undefined, { width: 3, depth: 2, height: 2.6 }),
  prop('boat', 40, 110, 'boat_sail', { width: 4, depth: 13, height: 12 }),
  prop('clutter', 22, 84, 'barrels'),
];
const heightAt = () => 0.4;
const waterLevelAt = (_x: number, z: number) => (z > 100 ? -1 : Number.NaN);

const parts: TownPart[] = [];
function create(props: MapProp[] = PROPS, night = 1) {
  const uniforms = fakeAtmosphereUniforms({ night });
  const context: TownContext = {
    scene: { props } as unknown as ZoneScene,
    sectors: planTownSectors(props),
    heightAt,
    waterLevelAt,
    uniforms,
    assets: null,
  };
  const part = createTownLife(context);
  parts.push(part);
  return {
    part,
    uniforms,
    find: <T>(name: string) => part.group.getObjectByName(name) as T | undefined,
  };
}
afterEach(() => {
  for (const part of parts.splice(0)) part.dispose();
  clearNightLightsForTests();
});

const HIGH = DEFAULT_RENDER_QUALITY;
const LOW: RenderQuality = {
  ...HIGH,
  terrain: 'flat',
  propModels: false,
  postProcessing: 'none',
  shadows: false,
  particleBudget: 0,
  landmarkViewM: 600,
};

describe('town life (M6.3 §6.3)', () => {
  it('draws the small props of the whole town in one batch and picks the look by distance', () => {
    const { part, find } = create();
    part.setQuality(HIGH);
    const batch = find<BatchedMesh>('town:small');
    expect(batch).toBeInstanceOf(BatchedMesh);
    if (!batch) return;
    const visible = () =>
      Array.from({ length: batch.instanceCount }, (_, i) => batch.getVisibleAt(i)).filter(Boolean);
    part.updateView(new Vector3(30, 5, 60), new Vector3());
    const near = visible().length;
    expect(near).toBeGreaterThan(0);
    part.updateView(new Vector3(30, 900, 5000), new Vector3());
    expect(visible()).toHaveLength(0);
    part.updateView(new Vector3(30, 5, 60), new Vector3());
    expect(visible()).toHaveLength(near);
    expect(part.pendingWork()).toBe(0);
  });

  it('covers on low the stalls of the townsfolk, whom low does not draw', () => {
    const [stall] = planTownSectors([prop('market_stall', 30, 60)]);
    const size = (people: { x: number; z: number }[], low: boolean) =>
      sectorGeometry(stall!, low ? 'low' : 'near', { heightAt, waterLevelAt, people })?.getIndex()
        ?.count ?? 0;
    const seller = { x: 30, z: 59.4 };
    const vertices = (residents: { x: number; z: number }[]) => {
      const props = [prop('market_stall', 30, 60)];
      const part = createTownLife({
        scene: { props } as unknown as ZoneScene,
        sectors: planTownSectors(props),
        heightAt,
        waterLevelAt,
        uniforms: fakeAtmosphereUniforms({ night: 0 }),
        assets: null,
        people: [seller],
        residents,
      });
      parts.push(part);
      part.setQuality(LOW);
      const batch = part.group.getObjectByName('town:small') as BatchedMesh;
      return batch.getGeometryRangeAt(0)?.count;
    };
    expect(size([], true)).not.toBe(size([seller], true));
    expect(vertices([])).toBe(size([], true));
    expect(vertices([seller])).toBe(size([seller], true));
  });

  it('changes the sector look with hysteresis', () => {
    expect(sectorLook(10, 'high', 'none')).toBe('near');
    expect(sectorLook(NEAR_M.high + 3, 'high', 'near')).toBe('near');
    expect(sectorLook(NEAR_M.high + 3, 'high', 'far')).toBe('far');
    expect(sectorLook(NEAR_M.high + 9, 'high', 'near')).toBe('far');
    expect(sectorLook(FAR_M.high + 1, 'high', 'none')).toBe('none');
    // `low` never builds the detailed geometry.
    expect(sectorLook(1, 'low', 'none')).toBe('far');
  });

  it('switches effects with the quality', () => {
    const { part, find } = create();
    part.setQuality(HIGH);
    expect(find<Points>('town:smoke')?.visible).toBe(true);
    expect(find<Mesh>('town:reflections')?.visible).toBe(true);
    expect(find<Mesh>('town:small')?.castShadow).toBe(true);
    part.setQuality(LOW);
    expect(find<Points>('town:smoke')?.visible).toBe(false);
    expect(find<Mesh>('town:reflections')?.visible).toBe(false);
    expect(find<Mesh>('town:pools')?.visible).toBe(false);
    expect(find<Mesh>('town:small')?.castShadow).toBe(false);
    // The lighthouse is a landmark: it shines on every preset.
    part.updateView(new Vector3(100, 5, 60), new Vector3());
    expect(find<Mesh>('town:beam')?.visible).toBe(true);
  });

  it('lets the beam shine at night and the gulls fly by day', () => {
    const night = create(PROPS, 1);
    night.part.setQuality(HIGH);
    night.part.updateView(new Vector3(40, 5, 90), new Vector3());
    expect(night.find<Mesh>('town:beam')?.visible).toBe(true);
    expect(night.find<Mesh>('town:gulls')?.visible).toBe(false);
    const day = create(PROPS, 0);
    day.part.setQuality(HIGH);
    day.part.updateView(new Vector3(40, 5, 90), new Vector3());
    expect(day.find<Mesh>('town:beam')?.visible).toBe(false);
    expect(day.find<Mesh>('town:gulls')?.visible).toBe(true);
  });

  it('registers its night lights and takes them back', () => {
    const { part } = create();
    expect(nightLightSources().size).toBe(
      townLightSources(planTownSectors(PROPS), { heightAt, waterLevelAt }).filter(
        (light) => light.intensity > 0,
      ).length,
    );
    expect(nightLightSources().size).toBeGreaterThan(5);
    part.dispose();
    expect(nightLightSources().size).toBe(0);
  });

  it('releases every GPU resource', () => {
    const { part } = create();
    part.setQuality(HIGH);
    const alive = new Set<string>();
    part.group.traverse((object) => {
      const mesh = object as Partial<Mesh>;
      if (!mesh.geometry || mesh.name === 'town:pools') return;
      const name = object.name;
      alive.add(name);
      mesh.geometry.addEventListener('dispose', () => alive.delete(name));
    });
    expect(alive.size).toBeGreaterThan(3);
    part.dispose();
    expect([...alive]).toEqual([]);
  });

  it('copes with a town that has nothing to light', () => {
    const { part } = create([prop('town_wall', 10, 10)]);
    part.setQuality(HIGH);
    part.updateView(new Vector3(), new Vector3());
    expect(part.group.children).toEqual([]);
  });
});

describe('night lights of the town', () => {
  const sectors = planTownSectors(PROPS);
  const ground = { heightAt, waterLevelAt };
  const lights = townLightSources(sectors, ground);

  it('puts the flame of a lamp post into its lantern', () => {
    const lamp = lights.find((light) => light.x === 30 && light.z === 95);
    expect(lamp?.y).toBeGreaterThan(2.5 + 0.4);
    expect(lamp?.y).toBeLessThan(3.2 + 0.4);
  });

  it('lays warm pools below lamps, not below the lantern of a boat', () => {
    const pools = townLightPools(sectors, lights, heightAt);
    expect(pools.some((pool) => pool.x === 30 && pool.z === 95)).toBe(true);
    expect(pools.every((pool) => pool.z < 100)).toBe(true);
  });

  it('finds the nearest water and mirrors only lights close to it', () => {
    expect(nearestWater(30, 95, waterLevelAt)).toMatchObject({ dirZ: 1, shore: 6, level: -1 });
    expect(nearestWater(30, 20, waterLevelAt)).toBeNull();
    const reflections = planReflections(sectors, lights, ground);
    expect(reflections.some((r) => r.x === 30 && r.z === 95)).toBe(true);
    expect(reflections.some((r) => r.z < 70)).toBe(false);
  });
});

describe('points of the town kit', () => {
  const sectors = planTownSectors(PROPS);

  it('finds the chimneys above the roofs and the forge', () => {
    const sources = smokeSources(sectors, heightAt);
    const forge = sources.find((source) => source.kind === 'forge');
    expect(forge?.y).toBeGreaterThan(8);
    expect(Math.hypot((forge?.x ?? 0) - 60, (forge?.z ?? 0) - 60)).toBeLessThan(7);
    const sparks = sources.find((source) => source.kind === 'sparks');
    expect(sparks?.y).toBeLessThan(2.5);
    for (const source of sources.filter((s) => s.kind === 'chimney')) {
      expect(source.y).toBeGreaterThan(6);
    }
  });

  it('lights the lantern room of the lighthouse', () => {
    const lamp = beaconLamp(sectors, heightAt);
    expect(lamp).toMatchObject({ x: 200, z: 95 });
    expect(lamp?.y).toBeGreaterThan(18);
    expect(lamp?.y).toBeLessThan(26);
    expect(beaconLamp([], heightAt)).toBeNull();
  });
});

describe('smoke, beam and gulls', () => {
  const chimney = (x: number): SmokeSource => ({ x, y: 10, z: 0, kind: 'chimney' });

  it('stays within its sprites and its share of the particle budget', () => {
    expect(smokeCount(0)).toBe(0);
    expect(smokeCount(1500)).toBe(150);
    expect(smokeCount(100_000)).toBe(SMOKE_MAX);
    const sources = [chimney(0), chimney(1), { ...chimney(2), kind: 'forge' as const }];
    const shares = smokeShares(sources, 90);
    expect(shares.reduce((sum, n) => sum + n, 0)).toBe(90);
    expect(shares[2]).toBeGreaterThan(shares[0] ?? 0);
    expect(smokeShares(sources, 2)).toEqual([1, 1, 0]);
  });

  it('turns the beam steadily and keeps it cheap', () => {
    expect(beamYaw(BEAM_TURN_S / 2) - beamYaw(0)).toBeCloseTo(Math.PI, 6);
    expect(beamYaw(BEAM_TURN_S * 3 + 1)).toBeCloseTo(beamYaw(1), 6);
    expect((beamGeometry().getIndex()?.count ?? 0) / 3).toBeLessThan(60);
  });

  it('keeps the beam dark through the afternoon and unchanged from sunset on', () => {
    expect(beamStrength(0.25)).toBe(0);
    expect(beamStrength(0.7)).toBeCloseTo(0.7, 6);
    expect(beamStrength(1)).toBe(1);
  });

  it('flies at most fourteen simple birds', () => {
    expect(gullCount('high')).toBe(GULLS_MAX);
    expect(gullCount('low')).toBe(0);
    const bird = gullGeometry();
    expect(bird.index.length / 3).toBeLessThan(40);
    expect(Math.max(...bird.index)).toBeLessThan(bird.position.length / 3);
  });
});
