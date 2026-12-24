/**
 * M6.3 (docs/milestones/M6.3.md §3.1, §10.2, ADR 0053): who draws which town prop. FIXED CONTRACT of
 * step C0: the world scene hands the generic prop layer only the props that are not town props
 * (`isTownProp`), so nothing is drawn twice.
 *
 * - kit (`isTownKitProp`): buildings, fortifications, a `bridge`, a garden wall (`hedge`) or a
 *   `waystone` with style `stone_base` and a `dock` with style `timber` → `town-layer.ts` (merged per 48 m sector);
 * - small (`isTownSmallProp`): pieces of streets, gardens and the harbour → `town-life.ts`.
 *
 * Every other `dock`, `waystone` and `bridge` stays an ordinary prop (`world/prop-layer.ts`).
 */
import type { MapProp, PropModel } from '@ronnage/content-schema';
import { hash01 } from '../world/ground-palette';

export const TOWN_KIT_MODELS: ReadonlySet<PropModel> = new Set<PropModel>([
  'town_house',
  'town_hall',
  'temple',
  'inn',
  'smithy',
  'warehouse',
  'shed',
  'windmill',
  'lighthouse',
  'town_wall',
  'town_gate',
  'round_tower',
  'quay_wall',
]);

export const TOWN_SMALL_MODELS: ReadonlySet<PropModel> = new Set<PropModel>([
  'fountain',
  'market_stall',
  'lamp_post',
  'garden_bed',
  'hedge',
  'planter',
  'clothes_line',
  'crane',
  'boat',
  'bollard',
  'net_rack',
  'salt_pan',
  'hay_stack',
  'wagon',
  'bench',
  'clutter',
  'shop_sign',
  'shipwreck',
  'rubble',
]);

export const TOWN_MODELS: ReadonlySet<PropModel> = new Set<PropModel>([
  ...TOWN_KIT_MODELS,
  ...TOWN_SMALL_MODELS,
]);

export const isTownKitProp = (prop: Pick<MapProp, 'model' | 'style'>): boolean =>
  TOWN_KIT_MODELS.has(prop.model) ||
  (prop.model === 'bridge' && prop.style === 'stone_base') ||
  (prop.model === 'dock' && prop.style === 'timber') ||
  ((prop.model === 'hedge' || prop.model === 'waystone') && prop.style === 'stone_base');
/** Where standing stones are basalt: Vraní kruh on the cliffs. Barrows and the marks of a ford stay plain stone. */
const BASALT_FROM = { x: 900, z: 1300 } as const;
export const isBasaltStone = (
  prop: Pick<MapProp, 'model'> & Partial<Pick<MapProp, 'x' | 'z'>>,
): boolean =>
  prop.model === 'standing_stone' &&
  (prop.x ?? 0) >= BASALT_FROM.x &&
  (prop.z ?? 0) >= BASALT_FROM.z;
/** M6.4: also the basalt stones of Vraní kruh, by their place (`basalt.ts`). */
export const isTownSmallProp = (
  prop: Pick<MapProp, 'model' | 'style'> & Partial<Pick<MapProp, 'x' | 'z'>>,
): boolean => (TOWN_SMALL_MODELS.has(prop.model) || isBasaltStone(prop)) && !isTownKitProp(prop);
export const isTownProp = (
  prop: Pick<MapProp, 'model' | 'style'> & Partial<Pick<MapProp, 'x' | 'z'>>,
): boolean => isTownKitProp(prop) || isTownSmallProp(prop);

/**
 * The stable identity of a town prop on the client: its position in centimetres (the map carries no
 * house ids). Every random choice (roof tint, dormers, window switch-off time…) hashes it, never
 * the index in `scene.props`, so adding a prop does not repaint the town. [0, 1).
 */
export function townHash(prop: Pick<MapProp, 'x' | 'z'>, salt: number): number {
  return hash01(Math.round(prop.x * 100), Math.round(prop.z * 100), salt);
}
