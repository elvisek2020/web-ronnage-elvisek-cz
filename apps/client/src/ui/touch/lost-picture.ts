/**
 * The browser took the picture of the world away (a tablet short of memory, a long time in the background): a veil says so
 * until it is back (`WorldView.picture.onPictureLost`), after a while with a button that loads the page again.
 */
import { el } from '../dom';
import type { TouchPage } from './page';
import './lost-picture.css';

/** It mostly comes back within a second or two. */
export const RELOAD_AFTER_MS = 5000;

export function bindLostPicture(
  { hud, t, view }: TouchPage,
  reload: () => void = () => window.location.reload(),
): void {
  if (!view) return;
  const text = el('p', {
    className: 'lost-picture__text',
    text: t('ui.touch.picture_lost'),
    attrs: { role: 'status' },
  });
  const button = el('button', {
    className: 'button button--primary lost-picture__reload',
    text: t('ui.touch.picture_reload'),
    attrs: { type: 'button' },
  });
  button.addEventListener('click', reload);
  const veil = el('div', { className: 'lost-picture' }, text, button);

  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  /** Only the time somebody looks at it counts: in the background nothing comes back. */
  const wait = () => {
    stop();
    if (!veil.isConnected || !button.hidden || document.hidden) return;
    timer = setTimeout(() => {
      button.hidden = false;
    }, RELOAD_AFTER_MS);
  };
  document.addEventListener('visibilitychange', wait);

  view.picture.onPictureLost((lost) => {
    button.hidden = true;
    if (lost) hud.append(veil);
    else veil.remove();
    wait();
  });
}
