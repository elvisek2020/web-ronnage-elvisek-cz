/**
 * M6.5: the geometries of dressed people (`dress.ts`), shared by everybody who wears the same and counted: a geometry
 * nobody wears stays for a while (people change clothes, leave and come back) and the oldest ones are freed. Joining
 * runs in turns, one person a frame, so a crowd that comes into view does not stop the picture.
 */
import type { Texture } from 'three';
import type { AssetRegistry } from '../../assets/asset-registry';
import type { Dress } from './dress';
import { FrameQueue } from './frame-queue';
import { HeadAtlas } from './head-atlas';

/** Geometries kept although nobody wears them. */
export const UNUSED_DRESSES = 24;

/** One texture (one mesh) of a dressed person. */
export interface DressLayer {
  readonly dress: Dress;
  /** Atlas of the clothes; their class may be another one than that of the wearer. */
  readonly atlas: Texture;
}

export interface DressedShape {
  /** The first one holds the head and most of the clothes. */
  readonly layers: readonly DressLayer[];
  readonly heads: Texture | null;
  /** Normal maps of the heads, in the same places. */
  readonly relief?: Texture | null;
}

interface Entry {
  readonly shape: DressedShape;
  wearers: number;
}

/** A worn geometry; `release` it once when the figure takes it off. */
export interface DressLease {
  readonly shape: DressedShape;
  release(): void;
}

export class DressCache {
  readonly heads = new HeadAtlas();
  /** Used last = at the end. */
  private readonly entries = new Map<string, Entry>();

  constructor(
    readonly queue: FrameQueue = new FrameQueue(),
    private readonly unusedLimit = UNUSED_DRESSES,
  ) {}

  /** Shapes kept, worn or not (tests, debug). */
  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** The shape under `key`, made when nobody has worn it yet. */
  wear(key: string, make: () => DressedShape): DressLease {
    const entry = this.entries.get(key) ?? { shape: make(), wearers: 0 };
    entry.wearers += 1;
    this.touch(key, entry);
    let worn = true;
    return {
      shape: entry.shape,
      release: () => {
        if (!worn) return;
        worn = false;
        entry.wearers -= 1;
        this.touch(key, entry);
        this.freeOld();
      },
    };
  }

  private touch(key: string, entry: Entry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  private freeOld(): void {
    let kept = 0;
    // The newest first: they are the likeliest to be worn again.
    for (const [key, { shape, wearers }] of [...this.entries].reverse()) {
      if (wearers > 0) continue;
      kept += shape.layers.length;
      if (kept <= this.unusedLimit) continue;
      this.entries.delete(key);
      for (const { dress } of shape.layers) dress.geometry.dispose();
    }
  }
}

const caches = new WeakMap<AssetRegistry, DressCache>();

/** The dresses made from the files of a registry (world and windows share them). */
export function dressCacheOf(registry: AssetRegistry): DressCache {
  let cache = caches.get(registry);
  if (!cache) caches.set(registry, (cache = new DressCache()));
  return cache;
}
