import { Group } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_RENDER_QUALITY, type RenderQuality } from '../render-quality';
import { boxModel, fakeRegistry } from '../world/fake-assets';
import {
  createAssetRegistry,
  type AssetRegistry,
  type AssetRegistryInternals,
} from './asset-registry';
import type { RenderAsset, RenderCatalog } from './catalog';
import { LoadTracker, firstEntryGroups, prefetchQuietly, trackGroups } from './preload';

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

  it('waits out an outage: no model is given up because the network was down', async () => {
    let online = false;
    const back: (() => void)[] = [];
    const requested: string[] = [];
    const models = ['asset.a', 'asset.b', 'asset.c'];
    const lazy = {
      assets: Object.fromEntries(models.map((id) => [id, asset('model', 'lazy')])),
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
