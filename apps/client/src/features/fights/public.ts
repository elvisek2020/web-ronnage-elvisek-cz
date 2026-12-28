/** Fights for the core and the other features (docs/milestones/R2.md §6). */
import type { BlinkedMessage } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';
import type { CastsView } from '../../fights/casts';
import type { FightWord } from '../../fights/dodge-word';
import type { GroundMarksView } from '../../fights/ground-marks';
import type { ShieldView } from '../../fights/shield';

export interface Fights {
  readonly marks: GroundMarksView;
  readonly casts: CastsView;
  /** The own shield now. */
  shield(): ShieldView;
  /** The own figure is drawn inside a mark that hits or burns players. */
  inDanger(): boolean;
  /** How long a word takes to the server and back now (ms), at most `MAX_ROUND_TRIP_MS`. */
  roundTripMs(): number;
  /** The word that stands over the bar now: „Uhni!“, V1 „Na kůru!“; null = none. */
  word(): FightWord | null;
  /** R2.2: somebody, maybe the own character, is suddenly elsewhere by its own skill. Returns the end of listening. */
  blinked(heard: (blink: BlinkedMessage) => void): () => void;
}
export const FIGHTS = serviceToken<Fights>('fights.now');
