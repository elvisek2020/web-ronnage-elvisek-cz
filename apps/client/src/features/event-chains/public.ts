import { serviceToken } from '@ronnage/shared';

/** The work at the object of an event (R2.3), whose name only the feature `event-chains` knows; the bar of casting asks. */
export const EVENT_WORK = serviceToken<{
  /** „Hašení ohně“, '' = it is something else. */
  label(): string;
}>('event_chains.work');
