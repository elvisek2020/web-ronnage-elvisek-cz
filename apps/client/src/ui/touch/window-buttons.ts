/**
 * A small window on the home screen of an iPad has three buttons of the system in its top left corner, and no safe area
 * says so: `html.in-window` makes room for them (page.css). In Safari they stand in the bar of Safari.
 */
import type { TouchPage } from './page';

export const IN_WINDOW_CLASS = 'in-window';

export interface PadWindow {
  readonly outerWidth: number;
  readonly outerHeight: number;
  readonly screen: { readonly width: number; readonly height: number };
}

/** `screen` of an iPad is always the upright one, so sides are compared by their length. */
export function isSmallWindow({ outerWidth, outerHeight, screen }: PadWindow): boolean {
  return (
    Math.max(outerWidth, outerHeight) < Math.max(screen.width, screen.height) ||
    Math.min(outerWidth, outerHeight) < Math.min(screen.width, screen.height)
  );
}

export function bindWindowButtons(
  _page: TouchPage,
  win: PadWindow & Pick<Window, 'addEventListener'> = window,
  icon: boolean = (navigator as { readonly standalone?: unknown }).standalone === true,
  root: Pick<HTMLElement, 'classList'> = document.documentElement,
): void {
  if (!icon) return;
  const measure = () => root.classList.toggle(IN_WINDOW_CLASS, isSmallWindow(win));
  win.addEventListener('resize', measure);
  measure();
}
