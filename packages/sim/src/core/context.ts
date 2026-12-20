import type { ContentBundle } from '@ronnage/content-schema';
import type { Clock } from './clock';
import type { EventBus } from './events';
import type { Rng } from './rng';
import type { World } from './world';

/** Everything a system, command handler or subscriber may touch. No I/O, ever. */
export interface SimContext {
  readonly world: World;
  readonly bus: EventBus;
  readonly rng: Rng;
  readonly clock: Clock;
  readonly content: ContentBundle;
  /** Fixed tick length in ms (e.g. 100 at 10 Hz). */
  readonly tickMs: number;
}
