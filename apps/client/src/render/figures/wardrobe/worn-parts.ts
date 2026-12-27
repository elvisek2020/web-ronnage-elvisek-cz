/**
 * M6.5: puts the worn pieces of one character together: loads the families, then lets the pieces say what they
 * change on their neighbours. A head piece takes the hair away, swaps it for the cut that fits under a hood or a
 * cap, and may hide the beard; a long robe covers trousers and boots. The rules come from the files, so they hold
 * for any mix of families and classes.
 */
import { type Group, type Material, Mesh, type Texture } from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import type { AssetRegistry, LoadedModel } from '../../assets/asset-registry';
import type { WornPiece, WornPieces } from './pieces';
import type { Piece } from './piece';
import { pieceStoreOf } from './piece-store';

/** What `resolveLook` adds to a look that wears pieces instead of the outfit of its class. */
export interface WornLook extends WornPieces {
  /** Option id of the body (`sturdy`): which shape of a set it takes. */
  readonly body: string;
  /** Which of the look's parts are its hair and its beard. */
  readonly hair: readonly string[];
  readonly beard: readonly string[];
}

/** A finished piece with the texture of its class. */
export interface DressedPiece {
  readonly piece: Piece;
  readonly atlas: Texture;
  /** Model asset it came from. */
  readonly asset: string;
  /** P2: colour over the painted one. */
  readonly dye?: string;
}

export interface WornParts {
  readonly pieces: readonly DressedPiece[];
  /** Hair and beard that show, and every other part of the look. */
  readonly parts: readonly LoadedModel[];
}

/** A part to load; `paint` = the haircut that lends its material (a cut has no texture of its own). */
export interface PartRef {
  readonly id: string;
  readonly paint?: string;
}

/** The parts of a look that show beside the piece on its head (null = bare head). Pure. */
export function partsBeside(
  worn: Pick<WornLook, 'hair' | 'beard'>,
  parts: readonly string[],
  head: Pick<Piece, 'hair' | 'beard'> | null,
): PartRef[] {
  const rule = head?.hair ?? 'whole';
  return parts.flatMap((id): PartRef[] => {
    if (worn.beard.includes(id)) return head?.beard === false ? [] : [{ id }];
    if (!worn.hair.includes(id) || rule === 'whole') return [{ id }];
    return rule === 'none' ? [] : [{ id: `${id}_${rule}`, paint: id }];
  });
}

/** How high a robe covers the pieces under it (m), null = not at all. */
export function coverOf(pieces: readonly DressedPiece[]): number | null {
  return pieces.find(({ piece }) => piece.slot === 'chest')?.piece.cover ?? null;
}

const isCovered = ({ piece }: DressedPiece): boolean =>
  piece.slot === 'legs' || piece.slot === 'feet';

const headOf = (pieces: readonly DressedPiece[]): Piece | null =>
  pieces.find(({ piece }) => piece.slot === 'head')?.piece ?? null;

const painted = new WeakMap<LoadedModel, LoadedModel>();

/** A hair cut with the material of the haircut it was made from; both files stay as loaded. */
function paintedCut(cut: LoadedModel, whole: LoadedModel): LoadedModel {
  let model = painted.get(cut);
  if (!model) {
    const materials: (Material | Material[])[] = [];
    whole.scene.traverse((node) => {
      if (node instanceof Mesh) materials.push((node as Mesh).material);
    });
    const scene = cloneSkeleton(cut.scene) as Group;
    scene.traverse((node) => {
      if (node instanceof Mesh && materials[0]) (node as Mesh).material = materials[0];
    });
    scene.updateMatrixWorld(true);
    model = { ...cut, scene };
    painted.set(cut, model);
  }
  return model;
}

/**
 * Loads what a character wears. A piece whose file is missing or broken is replaced by simple clothes; rejects
 * when those fail, too. Hair and beard are optional, as for every other look.
 */
export async function loadWorn(
  worn: WornLook,
  parts: readonly string[],
  registry: AssetRegistry,
  bodyModel: Promise<LoadedModel>,
): Promise<WornParts> {
  const store = pieceStoreOf(registry);
  const dressed = async (slot: WornPiece['slot'], from: Omit<WornPiece, 'slot'>) => {
    const [set, atlas] = await Promise.all([
      store.family(from.asset, worn.body),
      registry.atlas(from.atlas),
    ]);
    const piece = set.get(slot);
    if (!piece) throw new Error(`${from.asset} has no piece for ${slot}`);
    return { piece, atlas, asset: from.asset, ...(from.dye ? { dye: from.dye } : {}) };
  };
  const [body, ...pieces] = await Promise.all([
    bodyModel,
    ...worn.pieces.map((piece) =>
      dressed(piece.slot, piece).catch(() => dressed(piece.slot, worn.plain)),
    ),
  ]);
  const cover = coverOf(pieces);
  const [covered, shown] = await Promise.all([
    Promise.all(
      pieces.map(async (entry) =>
        cover !== null && isCovered(entry)
          ? { ...entry, piece: await store.covered(entry.piece, body, cover) }
          : entry,
      ),
    ),
    Promise.all(
      partsBeside(worn, parts, headOf(pieces)).map(({ id, paint }) =>
        Promise.all([registry.model(id), paint ? registry.model(paint) : null]).then(
          ([model, whole]) => (whole ? paintedCut(model, whole) : model),
          () => null,
        ),
      ),
    ),
  ]);
  return { pieces: covered, parts: shown.filter((part) => part !== null) };
}

/** The same when everything is ready already (a figure then appears at once), else null. */
export function peekWorn(
  worn: WornLook,
  parts: readonly string[],
  registry: AssetRegistry,
  body: LoadedModel,
): WornParts | null {
  const store = pieceStoreOf(registry);
  const pieces: DressedPiece[] = [];
  for (const { slot, asset, atlas: atlasId, dye } of worn.pieces) {
    const piece = store.peek(asset, worn.body)?.get(slot);
    const atlas = registry.peekAtlas(atlasId);
    if (!piece || !atlas) return null;
    pieces.push({ piece, atlas, asset, ...(dye ? { dye } : {}) });
  }
  const cover = coverOf(pieces);
  for (const [i, entry] of pieces.entries()) {
    if (cover === null || !isCovered(entry)) continue;
    const piece = store.peekCovered(entry.piece, body, cover);
    if (!piece) return null;
    pieces[i] = { ...entry, piece };
  }
  const shown: LoadedModel[] = [];
  for (const { id, paint } of partsBeside(worn, parts, headOf(pieces))) {
    const model = registry.peekModel(id);
    const whole = paint ? registry.peekModel(paint) : null;
    if (!model || (paint && !whole)) return null;
    shown.push(whole ? paintedCut(model, whole) : model);
  }
  return { pieces, parts: shown };
}
