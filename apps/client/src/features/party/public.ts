/** What others may know of the bond (D1). */
import { serviceToken } from '@ronnage/shared';

export interface Party {
  /** Name of the friend „Sejít se“ leads to now, null = no such channel is known here (a page that came back into the middle of one). */
  meeting(): string | null;
  /** Another member is in the game; one who has only left it, or lost his connection for good, is no company. The same question as `registerCompany` of the simulation. */
  hasCompany(): boolean;
}
export const PARTY = serviceToken<Party>('party');
