import { serviceToken } from '@ronnage/shared';

/** The picture of a tick that burns (M4.18): the combat shows it, the edge of the screen answers. */
export const BURNS = serviceToken<{ burned(): void }>('hazards.burns');
