/** Fights for the core and the other features (docs/milestones/R2.md §6). */
import { serviceToken } from '@ronnage/shared';
import type { CastsView } from '../../fights/casts';
import type { GroundMarksView } from '../../fights/ground-marks';
import type { ShieldView } from '../../fights/shield';

export interface Fights {
  readonly marks: GroundMarksView;
  readonly casts: CastsView;
  /** The own shield now. */
  shield(): ShieldView;
  /** The own figure is drawn inside a mark that hits or burns players. */
  inDanger(): boolean;
  /** „Uhni!“ stands over the bar now. */
  dodge(): boolean;
}
export const FIGHTS = serviceToken<Fights>('fights.now');
