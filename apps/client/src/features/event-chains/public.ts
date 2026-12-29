import { serviceToken } from '@ronnage/shared';
import type { Signal } from '../../host/signal';

/** The work at the object of an event (R2.3), whose name only the feature `event-chains` knows; the bar of casting asks. */
export const EVENT_WORK = serviceToken<{
  /** „Hašení ohně“, '' = it is something else. */
  label(): string;
  /** The own character has just put out a fire of a step, never the lighting of a lamp. */
  readonly doused: Signal<[]>['on'];
}>('event_chains.work');
