/**
 * What Safari on an iPad does with the page by itself and the game cannot use (docs/modules/client-shell.md „Prsty a
 * prohlížeč“, measured in Safari 27.3): two fingers on a panel zoom the page 3 × for good, and after writing the page can
 * stay 20 px too high. Text selection is switched off in hud.css. Without a touch screen nothing is bound.
 *
 * Never listen to `gesturestart` or `gesturechange` on the document instead: Safari then loses the clicks of quick taps.
 */
export interface TouchPage {
  document: Pick<Document, 'activeElement' | 'addEventListener'>;
  window: Pick<Window, 'scrollTo'> & {
    readonly visualViewport: Pick<VisualViewport, 'scale' | 'addEventListener'> | null;
  };
  /** `navigator.maxTouchPoints`. */
  touchPoints: number;
}

/** Fields that call no keyboard. */
const NO_WRITING = /^(?:button|checkbox|color|file|image|radio|range|reset|submit)$/;

/** The software keyboard is up for this element (then Safari moves the page so that it is seen). */
export function isWritingField(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NO_WRITING.test(target.type);
  return target instanceof HTMLTextAreaElement || target.isContentEditable;
}

export function keepPageStill({ document: doc, window: win, touchPoints }: TouchPage): void {
  if (touchPoints < 1) return;
  const zoomed = () => (win.visualViewport?.scale ?? 1) > 1.01;
  // `touch-action: none` on the page is not enough: Safari zooms on a list all the same. A page that is zoomed already
  // (by two fingers before the client was there, or in an older version: a reload keeps it) must go back the same way.
  doc.addEventListener(
    'touchmove',
    (event) => {
      if (event.touches.length > 1 && event.cancelable && !zoomed()) event.preventDefault();
    },
    { capture: true, passive: false },
  );

  // The page is never taller than the window, so its place is always the top.
  const settle = () => {
    // Zoomed by the system or a trackpad: the top left corner is not what the player looks at.
    if (zoomed()) return;
    win.scrollTo(0, 0);
  };
  doc.addEventListener(
    'focusout',
    (event) => {
      // After the click of the tap that took the focus: Safari makes none when the page moves before it.
      if (isWritingField(event.target) && !isWritingField(event.relatedTarget))
        setTimeout(() => {
          if (!isWritingField(doc.activeElement)) settle();
        });
    },
    true,
  );
  // The keyboard goes away later than the focus, and a field that is removed never says `focusout`.
  win.visualViewport?.addEventListener('resize', () => {
    if (!isWritingField(doc.activeElement)) settle();
  });
}
