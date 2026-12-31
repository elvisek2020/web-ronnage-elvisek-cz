/**
 * What listens to fingers outside the world itself (docs/modules/client-touch.md). `startTouch` runs once, when the touch
 * mode comes (`input/touch-mode.ts`): on a computer nothing of it is ever bound. Every line is a module of its own, so
 * whoever fills one does not open this file.
 */
import { bindHold } from './hold';
import { bindKeyboard } from './keyboard';
import { bindLostPicture } from './lost-picture';
import type { TouchPage } from './page';
import { bindTurnSign } from './phone/turn-sign';
import { bindSecondFinger } from './second-finger';
import { bindWindowButtons } from './window-buttons';

export { showHeld } from './held';

export function startTouch(page: TouchPage): void {
  bindSecondFinger(page);
  bindHold(page);
  bindKeyboard(page);
  bindWindowButtons(page);
  bindLostPicture(page);
  bindTurnSign(page);
}
