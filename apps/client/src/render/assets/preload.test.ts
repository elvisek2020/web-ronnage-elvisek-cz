import { encodeAppearance } from '@ronnage/protocol';
import { Group, Scene } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../../ui/admin/test-dom';
import { dressCacheOf } from '../figures/wardrobe/dress-cache';
import { ownCharacterOf } from '../figures/own-character';
import {
  hasContent,
  shippedCatalogs,
  shippedRegistry,
  starterGear,
} from '../figures/wardrobe/shipped-fixture';
import { PlayerFigures } from '../players';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render-quality';
import { setWorldCover } from '../world-cover';
import { boxModel, fakeRegistry } from '../world/fake-assets';
import {
  createAssetRegistry,
  type AssetRegistry,
  type AssetRegistryInternals,
} from './asset-registry';
import type { RenderAsset, RenderCatalog } from './catalog';
import {
  LoadTracker,
  firstEntryGroups,
  prefetchQuietly,
  trackGroups,
  trackOwnFigure,
} from './preload';

const LOW: RenderQuality = {
  ...DEFAULT_RENDER_QUALITY,
  models: false,
  propModels: false,
  terrain: 'flat',
  groundCoverDensity: 0,
};

const asset = (kind: RenderAsset['kind'], group: RenderAsset['group'], bytes = 100) => ({
  file: 'x',
  v: '0',
  kind,
  bytes,
  group,
});

const catalog = {
  assets: {
    'asset.body': asset('model', 'lobby', 300),
    'asset.font': asset('font', 'lobby', 999),
    'asset.grass': asset('texture', 'world', 100),
    'asset.wolf': asset('model', 'lazy'),
    'asset.song': asset('audio', 'lazy'),
    'asset.arch': asset('model', 'region'),
    'asset.robe': asset('model', 'wear'),
  },
} as unknown as RenderCatalog;

describe('first entry (M4.15 §5.2)', () => {
  it('needs no asset groups on low, the figure, the town and the grass elsewhere', () => {
    expect(firstEntryGroups(LOW)).toEqual([]);
    expect(firstEntryGroups(DEFAULT_RENDER_QUALITY)).toEqual(['lobby', 'world', 'detail']);
  });

  it('weighs models and textures by bytes; a failed load counts as finished', async () => {
    const registry = fakeRegistry({ 'asset.body': boxModel('asset.body') });
    const tracker = new LoadTracker();
    let open: () => void = () => {};
    tracker.add(new Promise<void>((resolve) => (open = resolve)), 400);
    // `asset.grass` is missing (404).
    trackGroups(tracker, ['lobby', 'world'], catalog, registry);
    expect(registry.requests).toEqual(['asset.body', 'asset.grass']);
    expect(tracker.share).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tracker.share).toBeCloseTo(0.5);
    open();
    await tracker.done();
    expect(tracker.share).toBe(1);
  });

  it('is finished with nothing to load', async () => {
    const tracker = new LoadTracker();
    trackGroups(tracker, ['world'], null, fakeRegistry({}));
    await tracker.done();
    expect(tracker.share).toBe(1);
  });
});

describe.skipIf(!hasContent)('the own character (M6.5)', () => {
  const { render, items } = hasContent ? shippedCatalogs() : ({} as never);
  /** Every class with every body, as the lobby knows a character that was made a moment ago. */
  const NEW = Object.entries(hasContent ? starterGear() : {}).flatMap(([classId, gear]) =>
    ['sturdy', 'slender'].flatMap((body) =>
      [false, true].map((hideHead) => ({ classId, body, hideHead, gear })),
    ),
  );
  const bytesOf = (files: readonly string[]) =>
    Object.values(render.assets)
      .filter(({ file }) => files.includes(file))
      .reduce((sum, { bytes }) => sum + bytes, 0);

  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
    setWorldCover('none');
  });

  it('is asked about two classes, each in a head piece and with a weapon', () => {
    expect(NEW.map(({ classId }) => classId)).toHaveLength(8);
    for (const { gear } of NEW) {
      expect(gear.weapon).toMatch(/^item\./);
      expect(gear.worn).toMatch(/^\w+,/);
    }
  });

  it.each(NEW)(
    'brings everything a new $classId ($body, head hidden: $hideHead) shows, so its body stands there at once',
    async ({ classId, body, hideHead, gear }) => {
      const appearance = { ...render.classes[classId]!.defaults, body };
      const own = ownCharacterOf({ classId, appearance, gear }, hideHead);
      const registry = shippedRegistry(render);
      const tracker = new LoadTracker();
      trackGroups(tracker, ['lobby', 'world'], render, registry);
      trackOwnFigure(tracker, own, { catalog: render, registry, items });
      expect(tracker.share).toBeLessThan(1);
      await tracker.done();

      // The groups and the own things fit the budget of the first entry; nobody else's clothes come along.
      const wear = registry.requests.filter((file) => file.startsWith('game/wear/'));
      expect(new Set(wear).size).toBe(wear.length);
      expect(wear.some((file) => /game\/wear\/(warden|mage)\/(?!plain)/.test(file))).toBe(false);
      expect(bytesOf(registry.requests)).toBeLessThanOrEqual(5_000_000);

      // Behind the loading screen the zone says who it is: not one more request, the body is there.
      // Without a canvas the heads stay unpainted; made before there is a document that has none.
      dressCacheOf(registry);
      installFakeDocument();
      setWorldCover('build');
      const before = registry.requests.length;
      const figures = new PlayerFigures(
        new Scene(),
        () => '#888888',
        (key) => key,
        {
          registry,
          catalog: render,
          itemCatalog: items,
        },
      );
      // The wish at the start of the visit, then the state. `self` may come before or (a player who comes back) after it.
      figures.setOwnHeadHidden(hideHead);
      figures.upsert(
        {
          ...{ id: 1, name: '', classId, x: 0, z: 0, heading: 0, moving: false, level: 1 },
          ...{ hpPct: 100, dead: false, sitting: false, casting: '', castMs: 0, targetId: 0 },
          appearance: encodeAppearance(appearance),
          ...gear,
        },
        0,
      );
      figures.setSelf(1);
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(figures.selfBodyShown()).toBe(true);
      expect(figures.stats().models).toBe(1);
      expect(registry.requests).toHaveLength(before);
      figures.clear();
    },
  );

  it('asks for the outfit of the class while nobody says what is worn', async () => {
    const registry = shippedRegistry(render);
    const tracker = new LoadTracker();
    const own = { classId: 'class.rune_mage', appearance: {} };
    trackOwnFigure(tracker, own, { catalog: render, registry, items });
    await tracker.done();
    expect(registry.requests).toContain('game/characters/outfit_peasant_slender.glb');
    expect(registry.requests).toContain('game/wear/staffs/apprentice_staff.glb');
    expect(registry.requests.some((file) => file.startsWith('game/wear/mage/'))).toBe(false);
  });

  it('is nothing without a catalog', async () => {
    const tracker = new LoadTracker();
    trackOwnFigure(tracker, { classId: 'class.warden', appearance: {} }, { catalog: null });
    await tracker.done();
    expect(tracker.share).toBe(1);
  });
});

describe('quiet prefetch (M4.15 §5.3)', () => {
  /** Idle queue run by hand. */
  function idleQueue() {
    const jobs: Array<() => void> = [];
    return {
      idle: (job: () => void) => {
        jobs.push(job);
        return () => void jobs.splice(jobs.indexOf(job), 1);
      },
      async run() {
        jobs.shift()?.();
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
      jobs,
    };
  }

  it('loads creatures, then regions, one per idle moment, over failures', async () => {
    const registry = fakeRegistry({});
    const queue = idleQueue();
    prefetchQuietly(DEFAULT_RENDER_QUALITY, catalog, registry, queue.idle);
    expect(registry.requests).toEqual([]);
    await queue.run();
    expect(registry.requests).toEqual(['asset.wolf']);
    await queue.run();
    expect(registry.requests).toEqual(['asset.wolf', 'asset.arch']);
    await queue.run();
    expect(queue.jobs).toEqual([]);
  });

  it.skipIf(!hasContent)(
    'never names clothes of players, whatever the shipped manifest holds',
    async () => {
      const { render } = shippedCatalogs();
      const registry = fakeRegistry({});
      const queue = idleQueue();
      prefetchQuietly(DEFAULT_RENDER_QUALITY, render, registry, queue.idle);
      while (queue.jobs.length > 0) await queue.run();
      expect(registry.requests.length).toBeGreaterThan(50);
      expect(registry.requests.filter((id) => render.assets[id]?.group === 'wear')).toEqual([]);
      for (const quality of [LOW, DEFAULT_RENDER_QUALITY]) {
        expect(firstEntryGroups(quality)).not.toContain('wear');
      }
    },
  );

  it('waits out an outage: no model is given up because the network was down', async () => {
    let online = false;
    const back: (() => void)[] = [];
    const requested: string[] = [];
    const models = ['asset.a', 'asset.b', 'asset.c'];
    const lazy = {
      assets: Object.fromEntries(models.map((id) => [id, asset('model', 'lazy')])),
      visuals: {},
    } as unknown as RenderCatalog;
    const options: AssetRegistryInternals = {
      catalog: lazy,
      loadModel: (url: string) => {
        requested.push(url);
        return online
          ? Promise.resolve({ scene: new Group(), animations: [] })
          : Promise.reject(new TypeError('Load failed'));
      },
      classify: () => Promise.resolve('down'),
      wait: () => new Promise<void>((resolve) => back.push(resolve)),
    };
    const registry = createAssetRegistry(options);
    prefetchQuietly(DEFAULT_RENDER_QUALITY, lazy, registry, (job) => {
      const timer = setTimeout(job, 0);
      return () => clearTimeout(timer);
    });
    await vi.waitFor(() => expect(back).toHaveLength(1));
    expect(requested).toHaveLength(1);
    online = true;
    back[0]?.();
    await vi.waitFor(() =>
      expect(models.every((id) => registry.peekModel(id) !== null)).toBe(true),
    );
  });

  it('fetches nothing on low and stops when asked', async () => {
    const registry: AssetRegistry & { requests: string[] } = fakeRegistry({});
    const low = idleQueue();
    prefetchQuietly(LOW, catalog, registry, low.idle);
    await low.run();
    const queue = idleQueue();
    prefetchQuietly(DEFAULT_RENDER_QUALITY, catalog, registry, queue.idle)();
    await queue.run();
    expect(registry.requests).toEqual([]);
  });
});
