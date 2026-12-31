/**
 * The page is a phone (docs/modules/client-phone.md): `html.is-phone` for the sheets, `isPhoneMode()` for the code. Decided once at
 * the start from the short side of the screen, not of the window: a small window of a tablet stays a tablet. A phone is always in the
 * touch mode; without this class nothing of a tablet or a computer is different.
 */

/** `html.is-phone`. */
export const PHONE_CLASS = 'is-phone';
/** CSS px: the largest phones have 440, the smallest tablets 744. */
export const PHONE_SHORT_SIDE_PX = 600;

export interface PhoneDevice {
  /** `isTablet` (desktop/client-system.ts): a tablet or a phone, by what the device is. */
  readonly handheld: boolean;
  readonly screen: { readonly width: number; readonly height: number };
  /** Query of the address: `?phone=1|0` decides for tests and pictures. */
  readonly search: string;
}

export function isPhone({ handheld, screen, search }: PhoneDevice): boolean {
  const forced = new URLSearchParams(search).get('phone');
  if (forced === '1') return true;
  if (forced === '0') return false;
  const short = Math.min(screen.width, screen.height);
  return handheld && short > 0 && short < PHONE_SHORT_SIDE_PX;
}

let on = false;

export const isPhoneMode = (): boolean => on;

/** Once per page, before `bindTouchMode`. */
export function bindPhoneMode(root: Pick<HTMLElement, 'classList'>, device: PhoneDevice): boolean {
  on = isPhone(device);
  root.classList.toggle(PHONE_CLASS, on);
  return on;
}
