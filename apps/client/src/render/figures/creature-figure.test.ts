import {
  AnimationClip,
  Box3,
  BoxGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  NumberKeyframeTrack,
} from 'three';
import { describe, expect, it } from 'vitest';
import type { AssetRegistry, LoadedModel } from '../assets/asset-registry';
import { catalogFixture } from './catalog-fixture';
import { creatureClips, CreatureFigure, templateHeight } from './creature-figure';
import { resolveCreature } from './creature-render';
import { assignAnimationLod, assignShadowCasters, shadowFigureLimit } from './figure-lod';

const catalog = catalogFixture();

function wolfModel(): LoadedModel {
  const scene = new Group();
  const body = new Mesh(new BoxGeometry(1, 2, 3), new MeshLambertMaterial({ color: 0x808080 }));
  body.name = 'body';
  body.position.y = 1; // 0 … 2 m tall
  scene.add(body);
  const clips = ['Idle', 'Walk', 'Gallop', 'Attack', 'Death', 'Eating'].map(
    (name) =>
      new AnimationClip(
        name,
        1,
        // Death: standing (x = 0) at t = 0, lying (x = 10) at the end.
        name === 'Death' ? [new NumberKeyframeTrack('body.position[x]', [0, 1], [0, 10])] : [],
      ),
  );
  return { assetId: 'asset.creature_wolf', scene, animations: clips };
}

function registry(fail = false): AssetRegistry & { flush(): Promise<void>; calls: number } {
  let loaded: LoadedModel | null = null;
  const queue: (() => void)[] = [];
  const self = {
    calls: 0,
    model(assetId: string) {
      self.calls += 1;
      return new Promise<LoadedModel>((resolve, reject) => {
        queue.push(() => {
          if (fail || assetId !== 'asset.creature_wolf') reject(new Error('404'));
          else resolve((loaded = wolfModel()));
        });
      });
    },
    texture: () => Promise.reject(new Error('no')),
    atlas: () => Promise.reject(new Error('no')),
    peekAtlas: () => null,
    peekModel: () => loaded,
    prefetch: () => {},
    dispose: () => {},
    async flush() {
      while (queue.length > 0) queue.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
  return self;
}

describe('resolveCreature', () => {
  it('returns the GLB visual for the wolf and procedural models for the rest', () => {
    const wolf = resolveCreature(catalog, 'wolf');
    expect(wolf.procedural).toBe('wolf');
    expect(wolf.visual).toMatchObject({
      assetId: 'asset.creature_wolf',
      heightM: 0.95,
      radiusM: 0.6,
      yawRad: 0,
      tint: false,
    });
    expect(wolf.visual?.clips.run).toBe('Gallop');
    expect(resolveCreature(catalog, 'spider')).toEqual({ visual: null, procedural: 'spider' });
    // Unknown model ids fall back to the procedural wolf without a GLB.
    expect(resolveCreature(catalog, 'dragon')).toEqual({ visual: null, procedural: 'wolf' });
    expect(resolveCreature(null, 'wolf')).toEqual({ visual: null, procedural: 'wolf' });
  });

  it('ignores an entry whose asset is not shipped', () => {
    const broken = catalogFixture();
    const assets = { ...broken.assets };
    delete assets['asset.creature_wolf'];
    expect(resolveCreature({ ...broken, assets }, 'wolf').visual).toBeNull();
  });

  it('maps boar and beetle to their models once shipped, procedural while planned (M4.3.1)', () => {
    const base = catalogFixture();
    const creatures = {
      ...base.visuals.characters.creatures,
      boar: {
        asset: 'asset.creature_boar',
        height_m: 0.9,
        radius_m: 0.65,
        yaw_deg: 0,
        tint: true,
        clips: { idle: 'Idle', walk: 'Walk', attack: 'Attack', death: 'Death' },
      },
      beetle: {
        asset: 'asset.creature_beetle',
        height_m: 0.55,
        radius_m: 0.6,
        yaw_deg: 0,
        tint: true,
        clips: {
          idle: 'Beetle_Idle',
          walk: 'Beetle_Walk',
          attack: 'Beetle_Attack',
          death: 'Beetle_Death',
        },
      },
    } as const;
    const visuals = {
      ...base.visuals,
      characters: { ...base.visuals.characters, creatures },
    };
    // Planned entries are left out of the client catalog (vite.config.ts): procedural look.
    const planned = { ...base, visuals };
    expect(resolveCreature(planned, 'boar')).toEqual({ visual: null, procedural: 'boar' });
    expect(resolveCreature(planned, 'beetle')).toEqual({ visual: null, procedural: 'beetle' });

    const lazy = { ...base.assets['asset.creature_wolf']!, group: 'lazy' as const };
    const shipped = {
      ...planned,
      assets: {
        ...base.assets,
        'asset.creature_boar': { ...lazy, file: 'game/creatures/boar.glb' },
        'asset.creature_beetle': { ...lazy, file: 'game/creatures/beetle.glb' },
      },
    };
    const boar = resolveCreature(shipped, 'boar');
    expect(boar.procedural).toBe('boar');
    expect(boar.visual).toMatchObject({ assetId: 'asset.creature_boar', heightM: 0.9, tint: true });
    const beetle = resolveCreature(shipped, 'beetle');
    expect(beetle.visual).toMatchObject({
      assetId: 'asset.creature_beetle',
      heightM: 0.55,
      radiusM: 0.6,
    });
    expect(beetle.visual?.clips.death).toBe('Beetle_Death');
  });
});

describe('creatureClips / templateHeight', () => {
  it('maps the content clip names and measures the rest height', () => {
    const model = wolfModel();
    const clips = creatureClips(model.animations, { idle: 'Idle', hit: 'Nope', run: 'Gallop' });
    expect(clips.idle?.name).toBe('Idle');
    expect(clips.run?.name).toBe('Gallop');
    expect(clips.hit).toBeUndefined();
    expect(templateHeight(model)).toBeCloseTo(2);
  });
});

describe('CreatureFigure', () => {
  it('loads the wolf lazily, scales it to height_m and keeps the procedural fallback', async () => {
    const assets = registry();
    const figure = new CreatureFigure('wolf', '#6b6f73', {
      registry: assets,
      catalog,
      models: true,
    });
    expect(assets.calls).toBe(1);
    expect(figure.modelShown).toBe(false);
    // Picking uses the GLB numbers as soon as models are on (no jump on swap-in).
    expect(figure.height).toBe(0.95);
    // M4.15: no stand-in while it loads.
    expect(figure.bodyShown).toBe(false);
    expect(figure.root.children[0]?.visible).toBe(false);
    await assets.flush();
    expect(figure.modelShown).toBe(true);
    expect(figure.bodyShown).toBe(true);
    const box = new Box3().setFromObject(figure.root.children[1]!);
    expect(box.max.y).toBeCloseTo(0.95, 2);
    figure.attack(0);
    figure.hit(10);
    figure.setDead(true, 20);
    figure.update(0.016, 30, 0, false, 1, true);
    figure.setModels(false);
    expect(figure.modelShown).toBe(false);
    expect(figure.root.children[0]?.visible).toBe(true);
    figure.dispose();
  });

  it('shows a model that loads after the kill already lying (no second fall)', async () => {
    const assets = registry();
    const figure = new CreatureFigure('wolf', '#6b6f73', {
      registry: assets,
      catalog,
      models: true,
    });
    figure.update(0.016, 1000, 0, false, 1, true);
    figure.setDead(true, 1000);
    figure.update(0.016, 3000, 0, false, 1, true);
    await assets.flush();
    expect(figure.modelShown).toBe(true);
    const body = figure.root.getObjectByName('body');
    expect(body?.position.x).toBeCloseTo(10);
    figure.update(0.016, 3016, 0, false, 1, true);
    expect(body?.position.x).toBeCloseTo(10);
    figure.dispose();
  });

  it('draws procedural creatures without loading anything', () => {
    const assets = registry();
    const spider = new CreatureFigure('spider', '#3a3a3a', {
      registry: assets,
      catalog,
      models: true,
    });
    expect(assets.calls).toBe(0);
    expect(spider.height).toBeGreaterThan(0);
    spider.update(0.016, 0, 0.05, true, 1.2, true);
    spider.dispose();
  });

  it('stays procedural when the model fails or models are off', async () => {
    const assets = registry(true);
    const wolf = new CreatureFigure('wolf', '#6b6f73', { registry: assets, catalog, models: true });
    await assets.flush();
    expect(wolf.modelShown).toBe(false);
    expect(wolf.root.children[0]?.visible).toBe(true);
    const off = new CreatureFigure('wolf', '#6b6f73', {
      registry: registry(),
      catalog,
      models: false,
    });
    expect(off.modelShown).toBe(false);
    expect(off.height).toBeCloseTo(1.2);
  });
});

describe('assignAnimationLod', () => {
  it('animates the nearest figures within the distance at the full rate', () => {
    const marks: Record<string, boolean> = {};
    const entry = (id: string, distance: number) => ({
      distanceSq: distance * distance,
      setFullRate: (full: boolean) => {
        marks[id] = full;
      },
    });
    const full = assignAnimationLod(
      [entry('far', 50), entry('a', 5), entry('b', 10), entry('c', 20), entry('d', 30)],
      3,
      40,
    );
    expect(full).toBe(3);
    expect(marks).toEqual({ a: true, b: true, c: true, d: false, far: false });
    expect(assignAnimationLod([entry('x', 1)], 0, 40)).toBe(0);
    expect(marks.x).toBe(false);
    expect(assignAnimationLod([entry('y', 1)], 5, Number.NaN)).toBe(0);
    // Off-screen figures never take a full-rate slot.
    const hidden = { ...entry('h', 1), visible: false };
    expect(assignAnimationLod([hidden, entry('n', 2)], 1, 40)).toBe(1);
    expect(marks.h).toBe(false);
    expect(marks.n).toBe(true);
  });
});

describe('assignShadowCasters', () => {
  it('lets the nearest visible figures cast, off-screen ones last', () => {
    const casts: Record<string, boolean> = {};
    const entry = (id: string, distance: number, visible = true) => ({
      distanceSq: distance * distance,
      visible,
      setFullRate: () => {},
      setCastShadow: (cast: boolean) => {
        casts[id] = cast;
      },
    });
    expect(
      assignShadowCasters([entry('far', 30), entry('off', 1, false), entry('near', 5)], 2),
    ).toBe(2);
    expect(casts).toEqual({ near: true, far: true, off: false });
    expect(shadowFigureLimit(48)).toBe(12);
    expect(shadowFigureLimit(24)).toBe(6);
    expect(shadowFigureLimit(0)).toBe(1);
  });
});
