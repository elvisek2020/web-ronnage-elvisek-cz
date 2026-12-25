/** A piece of the feature `touch` (features/touch/feature.ts): made once per visit of the world, when fingers are there. */
import type { WorldContext } from '../../host/context';
import type { ClientFeaturePart } from '../../host/parts';

/** What a piece may hear of the host. Windows, `Esc`, clicks and `F` belong to others. */
export type TouchHooks = Pick<
  ClientFeaturePart,
  | 'otherIntent'
  | 'selfReady'
  | 'roomChanged'
  | 'died'
  | 'selfChanged'
  | 'levelChanged'
  | 'frame'
  | 'dispose'
>;
export type TouchPart = (ctx: WorldContext) => TouchHooks;
