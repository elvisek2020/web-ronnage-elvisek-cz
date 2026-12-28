/**
 * M6.5: the finished pieces of every family, per body. A set file is turned once into geometries that are ready
 * to be joined (dyed cloth marked, shape of the body, triangles of the other body left out, right halves) and
 * shared by everybody who wears it; the graphics card never sees them, only what `dress.ts` makes of them. **The pieces are never changed or disposed by a figure**, and
 * the loaded template of the registry stays as it came from the file.
 *
 * The order matters: every range in the `extras` of a file counts corners of the index **as stored**, so the
 * shape (it needs every face) and the marks of the dyed cloth come before `omit`, and `mirror` comes last.
 */
import { type BufferGeometry, Float32BufferAttribute, SkinnedMesh } from 'three';
import type { AssetRegistry, LoadedModel } from '../../assets/asset-registry';
import { OUTFIT_TINT_ATTRIBUTE } from '../outfit-tint';
import { bodyShape, omitRanges, rangesOf, type IndexRange } from './both-bodies';
import { coveredPiece } from './cover';
import { BARE_ATTRIBUTE } from './dress';
import { FrameQueue } from './frame-queue';
import { mirrored } from './mirror';
import type { Piece, PieceSet } from './piece';
import { WORN_SLOTS, type WornSlot } from './pieces';

/** Marks the vertices of `ranges`: cloth in the player's colour (`OUTFIT_TINT_ATTRIBUTE`) or skin (`BARE_ATTRIBUTE`). */
function mark(geometry: BufferGeometry, name: string, ranges: readonly IndexRange[]): void {
  if (ranges.length === 0) return;
  const mask = new Float32BufferAttribute(geometry.getAttribute('position').count, 1);
  const index = geometry.index!;
  for (const [start, count] of ranges) {
    for (let i = start; i < start + count; i += 1) mask.setX(index.getX(i), 1);
  }
  geometry.setAttribute(name, mask);
}

function finished(mesh: SkinnedMesh, slot: WornSlot): Piece {
  const extras = mesh.userData as Record<string, unknown>;
  const joints = mesh.skeleton.bones.map(({ name }) => name);
  // The shape comes from a copy, so marks and cuts never reach the template.
  let geometry = bodyShape(mesh.geometry, mesh.morphTargetInfluences?.[0] ?? 0);
  const dye = rangesOf(extras.dye);
  mark(geometry, OUTFIT_TINT_ATTRIBUTE, dye);
  mark(geometry, BARE_ATTRIBUTE, rangesOf(extras.bare));
  const mirror = omitRanges(geometry, rangesOf(extras.omit), rangesOf(extras.mirror)[0] ?? null);
  if (mirror) geometry = mirrored(geometry, mirror, joints);
  const { hair, cover } = extras;
  return {
    slot,
    geometry,
    joints,
    inverses: mesh.skeleton.boneInverses,
    dyed: dye.length > 0,
    hair: hair === 'none' || hair === 'hood' || hair === 'cap' ? hair : 'whole',
    beard: extras.beard !== false,
    cover: typeof cover === 'number' ? cover : null,
  };
}

/** The pieces a set file holds for `body`; the template stays untouched. Throws when there are none. */
export function piecesFor(model: LoadedModel, body: string): PieceSet {
  const pieces = new Map<WornSlot, Piece>();
  model.scene.traverse((node) => {
    if (!(node instanceof SkinnedMesh) || node.userData.body !== body) return;
    const slot = WORN_SLOTS.find((name) => name === node.userData.slot);
    if (slot) pieces.set(slot, finished(node as SkinnedMesh, slot));
  });
  if (pieces.size === 0) throw new Error(`no pieces for the body ${body}`);
  return pieces;
}

export class PieceStore {
  private readonly loading = new Map<string, Promise<PieceSet>>();
  private readonly ready = new Map<string, PieceSet>();
  private readonly covers = new WeakMap<Piece, Map<string, Piece>>();

  constructor(
    private readonly registry: AssetRegistry,
    private readonly queue: FrameQueue = new FrameQueue(),
    // eslint-disable-next-line no-console -- one line per broken file, as the registry does
    private readonly warn: (message: string) => void = (message) => console.warn(message),
  ) {}

  /** The pieces of a family for a body; rejects when the file is missing or broken (told once). */
  family(assetId: string, body: string): Promise<PieceSet> {
    const key = `${assetId}|${body}`;
    let set = this.loading.get(key);
    if (!set) {
      set = this.registry.model(assetId).then(async (model) => {
        try {
          const pieces = await this.queue.run(() => piecesFor(model, body));
          this.ready.set(key, pieces);
          return pieces;
        } catch (error) {
          this.warn(`[wardrobe] ${assetId}: ${String(error)}`);
          throw error;
        }
      });
      this.loading.set(key, set);
    }
    return set;
  }

  /** The pieces if they are ready, else null. */
  peek(assetId: string, body: string): PieceSet | null {
    return this.ready.get(`${assetId}|${body}`) ?? null;
  }

  /** Trousers or boots under a robe that covers them down to `height` (m). */
  async covered(piece: Piece, body: LoadedModel, height: number): Promise<Piece> {
    const known = this.peekCovered(piece, body, height);
    if (known) return known;
    return this.queue.run(() => {
      // Somebody else may have asked in the meantime.
      const made = this.peekCovered(piece, body, height) ?? coveredPiece(piece, body.scene, height);
      const variants = this.covers.get(piece) ?? new Map<string, Piece>();
      this.covers.set(piece, variants.set(coverKey(body, height), made));
      return made;
    });
  }

  peekCovered(piece: Piece, body: LoadedModel, height: number): Piece | null {
    return this.covers.get(piece)?.get(coverKey(body, height)) ?? null;
  }
}

const coverKey = (body: LoadedModel, height: number): string => `${body.assetId}|${height}`;

const stores = new WeakMap<AssetRegistry, PieceStore>();

/** The pieces made from the files of a registry (one store each, world and windows share it). */
export function pieceStoreOf(registry: AssetRegistry): PieceStore {
  let store = stores.get(registry);
  if (!store) stores.set(registry, (store = new PieceStore(registry)));
  return store;
}
