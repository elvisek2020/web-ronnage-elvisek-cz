/** For whoever shows something that runs while the character only stands there (docs/modules/client-shell.md „Klid“). */
import { serviceToken } from '@ronnage/shared';

export interface Pace {
  /** Every picture for so long from now on (ms), whatever else is still. */
  keep(forMs: number): void;
}
export const PACE = serviceToken<Pace>('calm.pace');
