/** Notes on this phone that somebody has played on it: only then the title speaks of the home screen (`ui/touch/install-note.ts`). */
import { DEVICE_STORAGE } from '../../../host/tokens';
import { isPhoneMode } from '../../../input/phone-mode';
import { PLAYED_KEY } from '../install-note';
import type { TouchPart } from '../part';

export const playedMark: TouchPart = (ctx) =>
  isPhoneMode() ? { selfReady: () => ctx.find(DEVICE_STORAGE)?.setItem(PLAYED_KEY, '1') } : {};
