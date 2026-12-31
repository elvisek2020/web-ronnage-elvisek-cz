/**
 * How far the camera of a phone stands (docs/modules/client-phone.md): the lower the page, the nearer, so that the own character is about
 * equally tall on every phone, with a row of tabs over the page and without it. What the player pinched stays his: only the share changes.
 */
export interface PhoneRig {
  readonly currentDistance: number;
  zoomBy(factor: number): void;
}

/** Metres of distance per px of the page: 11.5 m on 330 px, 15.4 m on 440 px, the character is some 50 px tall on both. */
const METRES_PER_PX = 0.035;
/** A page lower than this share of the screen has a keyboard under it: that is no other page. */
const LEAST_SHARE = 0.65;

export const phoneDistance = (pageHeight: number): number => pageHeight * METRES_PER_PX;

export type PhonePage = Pick<Window, 'innerWidth' | 'innerHeight' | 'addEventListener'> & {
  readonly screen: { readonly width: number; readonly height: number };
};

/** From now on; the world is played sideways only, so an upright page says nothing yet. */
export function bindPhoneCamera(page: PhonePage, rig: PhoneRig): void {
  let fitted: number | null = null;
  const fit = () => {
    const { innerWidth: width, innerHeight: height, screen } = page;
    if (width <= height || height < LEAST_SHARE * Math.min(screen.width, screen.height)) return;
    if (height === fitted) return;
    rig.zoomBy(
      phoneDistance(height) / (fitted === null ? rig.currentDistance : phoneDistance(fitted)),
    );
    fitted = height;
  };
  fit();
  page.addEventListener('resize', fit);
}
