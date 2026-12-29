import { serviceToken } from '@ronnage/shared';
import type { Signal } from '../../host/signal';

/** What the character has just used of a quest, told once by the log, never for what was so before it came. */
export const SEEN = serviceToken<{
  /** Id of the object. */
  readonly used: Signal<[objectId: string]>['on'];
}>('seen.used');
