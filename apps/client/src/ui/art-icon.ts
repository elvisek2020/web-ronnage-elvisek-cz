/**
 * M4.15 (docs/milestones/M4.15.md §8, docs/assets.md): painted icons of items, skills, basic
 * actions and money. The picture is looked up by id in the render catalog (`item.oak_cudgel` →
 * `asset.icon_item_oak_cudgel`), so new art needs no code. The vector icon stands in until the
 * picture has loaded and stays when there is none or it fails.
 *
 * A picture that loaded once on this page is drawn at once (panels rebuild their icons on every
 * inventory change and must not flash); a failed one is asked for again after `ART_RETRY_MS`.
 */
import type { SkillIcon } from '@ronnage/content-schema';
import { bakedBranchGuide } from '../answers/branch-guide';
import { bakedItemCatalog } from '../inventory/item-catalog';
import { assetUrl, renderCatalog } from '../render/assets/catalog';
import { el } from './dom';
import { icon, skillIcon } from './icons';
import { itemIcon } from './inventory/item-icons';
import './styles/art-icon.css';

/** A failed picture is not requested again for this long (ms). */
export const ART_RETRY_MS = 60_000;

/** Icon kinds by id prefix: `<prefix>.<name>` → `asset.icon_<group>_<name>`. */
const GROUPS: Readonly<Record<string, string>> = {
  item: 'item',
  skill: 'skill',
  /** `action.attack_melee`, `action.attack_cast`, `action.sit`. */
  action: 'skill',
  /** `currency.gold`. */
  currency: 'ui',
};

/** Asset id of the painted icon of an item, skill, action or currency id; null for other ids. */
export function artAssetId(id: string): string | null {
  const dot = id.indexOf('.');
  const prefix = id.slice(0, Math.max(dot, 0));
  const name = id.slice(dot + 1);
  if (dot < 0 || name === '' || !Object.hasOwn(GROUPS, prefix)) return null;
  return `asset.icon_${GROUPS[prefix]}_${name}`;
}

const loaded = new Set<string>();
/** URL → time of the last failure. */
const failed = new Map<string, number>();

/** URL of the painted icon, null when there is none or it failed a moment ago. */
function artUrl(id: string): string | null {
  const catalog = renderCatalog();
  const assetId = artAssetId(id);
  const url = catalog && assetId ? assetUrl(catalog, assetId) : null;
  if (url === null) return null;
  const at = failed.get(url);
  return at !== undefined && Date.now() - at < ART_RETRY_MS ? null : url;
}

/**
 * M6.1: a loaded picture is not a drawn one: Safari decodes it later and the place would stay empty for
 * a moment. Runs at once where the browser cannot tell.
 */
export function whenDecoded(image: HTMLImageElement, run: () => void): void {
  if (typeof image.decode === 'function') image.decode().then(run, run);
  else run();
}

function requestImage(url: string, done: (ok: boolean) => void): HTMLImageElement {
  const image = el('img', {
    className: 'art-icon__image',
    attrs: { alt: '', draggable: 'false', decoding: loaded.has(url) ? 'sync' : 'async' },
  });
  image.addEventListener('load', () => {
    loaded.add(url);
    failed.delete(url);
    whenDecoded(image, () => done(true));
  });
  image.addEventListener('error', () => {
    loaded.delete(url);
    failed.set(url, Date.now());
    done(false);
  });
  image.src = url;
  return image;
}

/** The picture of `id` with `standIn` as the immediate stand-in and the fallback. */
function artIcon(id: string, standIn: Element, className: string): HTMLElement {
  const root = el('span', {
    className: `art-icon ${className}`.trimEnd(),
    attrs: { 'aria-hidden': 'true' },
  });
  const url = artUrl(id);
  if (url === null) {
    root.append(standIn);
    return root;
  }
  const known = loaded.has(url);
  const image = requestImage(url, (ok) => {
    root.classList.toggle('art-icon--painted', ok);
    if (!ok) root.replaceChildren(standIn);
    else if (!known) {
      root.classList.add('art-icon--fade');
      root.replaceChildren(image);
    }
  });
  if (known) {
    root.classList.add('art-icon--painted');
    root.append(image);
  } else root.append(standIn, image);
  return root;
}

const VECTOR = 'art-icon__vector';

/** P2: `item.dye` of this build. */
function dyeOf(itemId: string): string | undefined {
  const items = bakedItemCatalog()?.items;
  return items && Object.hasOwn(items, itemId) ? items[itemId]?.dye : undefined;
}

/** Painted icon of an item (or of the currency id); `iconId` is the vector icon of its content. */
export function itemArt(itemId: string, iconId: string, className = 'item-icon'): HTMLElement {
  const standIn = itemId.startsWith('currency.')
    ? el('span', { className: `${VECTOR} art-icon__coin` })
    : itemIcon(iconId, VECTOR, dyeOf(itemId));
  return artIcon(itemId, standIn, className);
}

/** R3: the build has a picture of its own for this skill. */
export function hasSkillArt(skillId: string): boolean {
  const catalog = renderCatalog();
  const assetId = artAssetId(skillId);
  return catalog !== null && assetId !== null && assetUrl(catalog, assetId) !== null;
}

/** R3: the buttons that forms of the branches took: such a skill without a picture of its own shows the one of its button. */
let takenBy: ReadonlyMap<string, string> | null = null;
function pictureOf(skillId: string, place: string | undefined): string {
  if (place !== undefined) return hasSkillArt(skillId) ? skillId : place;
  takenBy ??= new Map(
    Object.values(bakedBranchGuide()?.classes ?? {})
      .flatMap(({ stay, go }) => [...stay.ranks, ...go.ranks])
      .reverse() // The first button of a form that has two (`all_in`).
      .map(({ place, form }) => [form, place]),
  );
  const button = takenBy.get(skillId);
  return button === undefined || hasSkillArt(skillId) ? skillId : button;
}

/** `place` (R3) = the button it lies on, where that is known. */
export function skillArt(
  skillId: string,
  vector: SkillIcon,
  className = '',
  place?: string,
): HTMLElement {
  return artIcon(pictureOf(skillId, place), skillIcon(vector, VECTOR), className);
}

/** The basic actions of the bar and the skill book; the attack looks like the class's weapon. */
export function actionArt(
  action: 'attack' | 'sit',
  style: 'melee' | 'cast',
  className = '',
): HTMLElement {
  if (action === 'sit') return artIcon('action.sit', icon('sit', VECTOR), className);
  const vector = icon(style === 'cast' ? 'staff' : 'sword', VECTOR);
  return artIcon(`action.attack_${style}`, vector, className);
}

/**
 * Loads the pictures of some ids (items, skills, `action.*`, `currency.*`) ahead of their first
 * use. Resolves when each has loaded or failed; never rejects.
 */
export async function prefetchArt(ids: readonly string[]): Promise<void> {
  const urls = new Set(ids.map(artUrl).filter((url) => url !== null));
  await Promise.all(
    [...urls]
      .filter((url) => !loaded.has(url))
      .map((url) => new Promise<void>((resolve) => void requestImage(url, () => resolve()))),
  );
}

/** Tests only: forgets which pictures loaded or failed. */
export function resetArtForTests(): void {
  loaded.clear();
  failed.clear();
  takenBy = null;
}
