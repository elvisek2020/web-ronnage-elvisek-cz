/** The open lists of the two searches of `movement`: over cells (`findPath`) and over the parts of a zone (`findRoute`). */

/*
 * These are the hottest loops of a search. The arrays are read into locals and the comparisons are written out: with helper
 * calls per entry they cost about twice as much. No two different entries are equal, so what `pop` returns does not depend
 * on how a heap lies inside.
 */

/**
 * @internal The open list of `findRoute`: a binary min-heap ordered by (f, h, node), whatever numbers f and h are, kept in
 * growable typed arrays that are reused. Lazy deletion: a node may be pushed again with a better f; stale entries are
 * skipped when popped (closed check).
 */
export class OpenHeap {
  private f = new Float64Array(1024);
  private h = new Float64Array(1024);
  private index = new Int32Array(1024);
  size = 0;
  /**
   * The root was taken by `pop` and nothing stands there yet, the entries are the slots 1 to `size`. A search nearly always
   * pushes right after a pop, and often what comes next: that entry goes straight to the root instead of the last one
   * sinking from there to the bottom first.
   */
  private isRootTaken = false;

  clear(): void {
    this.size = 0;
    this.isRootTaken = false;
  }

  push(f: number, h: number, index: number): void {
    if (this.isRootTaken) {
      this.isRootTaken = false;
      this.size += 1;
      this.sink(f, h, index);
      return;
    }
    if (this.size === this.index.length) this.grow();
    const { f: fs, h: hs, index: indexes } = this;
    let i = this.size;
    this.size += 1;
    // Sift up: move parents that order after the new entry down into the hole.
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const fp = fs[parent] as number;
      if (fp < f) break;
      const hp = hs[parent] as number;
      const ip = indexes[parent] as number;
      if (fp === f && (hp < h || (hp === h && ip <= index))) break;
      fs[i] = fp;
      hs[i] = hp;
      indexes[i] = ip;
      i = parent;
    }
    fs[i] = f;
    hs[i] = h;
    indexes[i] = index;
  }

  /** Cell index of the smallest entry (caller checks `size > 0`). */
  pop(): number {
    if (this.isRootTaken) {
      const last = this.size;
      this.sink(this.f[last] as number, this.h[last] as number, this.index[last] as number);
    }
    this.isRootTaken = true;
    this.size -= 1;
    return this.index[0] as number;
  }

  /** Puts an entry into the empty root of `size` slots: smaller children move up until it fits. */
  private sink(f: number, h: number, index: number): void {
    const { f: fs, h: hs, index: indexes, size: n } = this;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      let fc = fs[child] as number;
      let hc = hs[child] as number;
      let ic = indexes[child] as number;
      const right = child + 1;
      if (right < n) {
        const fr = fs[right] as number;
        if (fr <= fc) {
          const hr = hs[right] as number;
          const ir = indexes[right] as number;
          if (fr < fc || hr < hc || (hr === hc && ir < ic)) {
            child = right;
            fc = fr;
            hc = hr;
            ic = ir;
          }
        }
      }
      if (fc > f || (fc === f && (hc > h || (hc === h && ic >= index)))) break;
      fs[i] = fc;
      hs[i] = hc;
      indexes[i] = ic;
      i = child;
    }
    fs[i] = f;
    hs[i] = h;
    indexes[i] = index;
  }

  private grow(): void {
    const capacity = this.index.length * 2;
    const f = new Float64Array(capacity);
    const h = new Float64Array(capacity);
    const index = new Int32Array(capacity);
    f.set(this.f);
    h.set(this.h);
    index.set(this.index);
    this.f = f;
    this.h = h;
    this.index = index;
  }
}

/**
 * @internal The open list of `findPath`, ordered by (f, h, cell index) like `OpenHeap`. Costs over cells are whole numbers,
 * so f and h fit into one number that orders like the pair, `f * 2^23 + h`: one comparison instead of two takes a fifth of
 * the time off the whole search.
 */
export class CostHeap {
  /** Largest h; f may be up to 2^30, then the key still is a whole number below 2^53. */
  static readonly MAX_H = 2 ** 23 - 1;
  private key = new Float64Array(1024);
  private index = new Int32Array(1024);
  size = 0;
  /** As in `OpenHeap`. */
  private isRootTaken = false;

  clear(): void {
    this.size = 0;
    this.isRootTaken = false;
  }

  push(f: number, h: number, index: number): void {
    const key = f * H_RANGE + h;
    if (this.isRootTaken) {
      this.isRootTaken = false;
      this.size += 1;
      this.sink(key, index);
      return;
    }
    if (this.size === this.index.length) this.grow();
    const { key: keys, index: indexes } = this;
    let i = this.size;
    this.size += 1;
    // Sift up: move parents that order after the new entry down into the hole.
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const kp = keys[parent] as number;
      if (kp < key) break;
      const ip = indexes[parent] as number;
      if (kp === key && ip <= index) break;
      keys[i] = kp;
      indexes[i] = ip;
      i = parent;
    }
    keys[i] = key;
    indexes[i] = index;
  }

  /** Cell index of the smallest entry (caller checks `size > 0`). */
  pop(): number {
    if (this.isRootTaken) {
      const last = this.size;
      this.sink(this.key[last] as number, this.index[last] as number);
    }
    this.isRootTaken = true;
    this.size -= 1;
    return this.index[0] as number;
  }

  /** Puts an entry into the empty root of `size` slots: smaller children move up until it fits. */
  private sink(key: number, index: number): void {
    const { key: keys, index: indexes, size: n } = this;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      let kc = keys[child] as number;
      const right = child + 1;
      if (right < n) {
        const kr = keys[right] as number;
        if (kr < kc || (kr === kc && (indexes[right] as number) < (indexes[child] as number))) {
          child = right;
          kc = kr;
        }
      }
      const ic = indexes[child] as number;
      if (kc > key || (kc === key && ic >= index)) break;
      keys[i] = kc;
      indexes[i] = ic;
      i = child;
    }
    keys[i] = key;
    indexes[i] = index;
  }

  private grow(): void {
    const key = new Float64Array(this.key.length * 2);
    const index = new Int32Array(this.key.length * 2);
    key.set(this.key);
    index.set(this.index);
    this.key = key;
    this.index = index;
  }
}

const H_RANGE = CostHeap.MAX_H + 1;
