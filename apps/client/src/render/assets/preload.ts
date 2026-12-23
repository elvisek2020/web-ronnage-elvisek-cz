/**
 * M4.15 (docs/milestones/M4.15.md §5): what the loading screen waits for before the game connects,
 * and what is fetched quietly while the player looks at the lobby or already plays.
 */
import type { AssetLoadGroup } from '@ronnage/content-schema';
import type { RenderQuality } from '../render-quality';
import { preloadZoneCollision } from '../zone-collision';
import { loadZoneScene } from '../zone-scenes';
import { sharedAssetRegistry, type AssetRegistry } from './asset-registry';
import { assetIdsOfGroup, renderCatalog, type RenderCatalog } from './catalog';

/** Rough weight of a zone's map chunks in the progress bar (bytes over the wire). */
const ZONE_CHUNK_BYTES = 400_000;

/** Weighted progress of several loads; a failed load counts as finished. */
export class LoadTracker {
  private total = 0;
  private finished = 0;
  private readonly loads: Promise<void>[] = [];

  add(load: Promise<unknown>, weight: number): void {
    const size = Math.max(weight, 1);
    this.total += size;
    const settle = () => {
      this.finished += size;
    };
    this.loads.push(load.then(settle, settle));
  }

  /** Finished share, 0–1 (1 when there is nothing to load). */
  get share(): number {
    return this.total === 0 ? 1 : this.finished / this.total;
  }

  /** Resolves when everything added so far has finished; never rejects. */
  async done(): Promise<void> {
    await Promise.all(this.loads);
  }
}

/** Asset groups the first picture of the world needs on a preset (none on `low`). */
export function firstEntryGroups(quality: RenderQuality): AssetLoadGroup[] {
  const groups: AssetLoadGroup[] = [];
  if (quality.models) groups.push('lobby');
  if (quality.terrain === 'textured' || quality.propModels) groups.push('world');
  // Grass and flowers around the character (0.4 MB): otherwise they pop up after the first look.
  if (quality.groundCoverDensity > 0) groups.push('detail');
  return groups;
}

/** Starts (or joins) the load of every model and texture of the groups. */
export function trackGroups(
  tracker: LoadTracker,
  groups: readonly AssetLoadGroup[],
  catalog: RenderCatalog | null = renderCatalog(),
  registry: AssetRegistry = sharedAssetRegistry(),
): void {
  if (!catalog) return;
  for (const group of groups) {
    for (const id of assetIdsOfGroup(catalog, group)) {
      const asset = catalog.assets[id];
      if (!asset) continue;
      if (asset.kind === 'model' || asset.kind === 'animations') {
        tracker.add(registry.model(id), asset.bytes);
      } else if (asset.kind === 'texture') tracker.add(registry.texture(id), asset.bytes);
    }
  }
}

/** Everything the first picture needs: the zone's map and collision grid and the asset groups. */
export function preloadFirstEntry(quality: RenderQuality, zoneId: string): LoadTracker {
  const tracker = new LoadTracker();
  tracker.add(loadZoneScene(zoneId), ZONE_CHUNK_BYTES);
  tracker.add(preloadZoneCollision(), ZONE_CHUNK_BYTES);
  trackGroups(tracker, firstEntryGroups(quality));
  return tracker;
}

/** Runs `job` when the page is idle (Safari has no `requestIdleCallback`). */
function whenIdle(job: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(job, { timeout: 2000 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(job, 200);
  return () => clearTimeout(handle);
}

/**
 * Loads creature and region models one after another while the page is idle, so later ones appear
 * complete. Creatures first (they come up to the player). Returns a function that stops it.
 * While the network is down the registry repeats the current download, so the queue waits with it.
 */
export function prefetchQuietly(
  quality: RenderQuality,
  catalog: RenderCatalog | null = renderCatalog(),
  registry: AssetRegistry = sharedAssetRegistry(),
  idle: (job: () => void) => () => void = whenIdle,
): () => void {
  if (!catalog || savesData()) return () => {};
  const modelsOf = (group: AssetLoadGroup) =>
    assetIdsOfGroup(catalog, group).filter((id) => catalog.assets[id]?.kind === 'model');
  const queue = [
    ...(quality.models ? modelsOf('lazy') : []),
    ...(quality.propModels ? modelsOf('region') : []),
  ];
  let cancel: () => void = () => {};
  let stopped = false;
  const next = () => {
    const id = queue.shift();
    if (id === undefined || stopped) return;
    const onward = () => {
      if (!stopped) cancel = idle(next);
    };
    registry.model(id).then(onward, onward);
  };
  cancel = idle(next);
  return () => {
    stopped = true;
    cancel();
  };
}

/** The player asked the browser to save data (Chrome's Data Saver): fetch only what is needed. */
function savesData(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

/** Lobby: fetches the first picture of the world while the player looks at the characters. */
export function prefetchWorldWhenIdle(quality: RenderQuality, zoneId: string): () => void {
  let cancel: () => void = () => {};
  let stopped = false;
  // The figure on the pedestal first, everything else when it is in.
  const lobby = new LoadTracker();
  if (quality.models) trackGroups(lobby, ['lobby']);
  void lobby.done().then(() => {
    if (!stopped) cancel = whenIdle(() => void preloadFirstEntry(quality, zoneId));
  });
  return () => {
    stopped = true;
    cancel();
  };
}
