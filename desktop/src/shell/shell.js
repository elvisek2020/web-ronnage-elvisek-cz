/* global document, location, window -- the bundled page, not the main process */
/** Fills the bundled page: `?reason=<key of cs.json page>&code=<technical code>&platform=…`. */
import texts from './cs.json' with { type: 'json' };

/** A quick failure must not make the button only blink. */
const RETRY_VISIBLE_MS = 800;
/** Longer than the longest try of the app (10 s). */
const RETRY_LIMIT_MS = 12_000;

const query = new URLSearchParams(location.search);
const reason = query.get('reason') ?? 'start';
const page = Object.hasOwn(texts.page, reason) ? texts.page[reason] : texts.page.server;
const element = (id) => document.getElementById(id);

element('title').textContent = page.title;
element('text').textContent = page.text ?? '';
document.body.dataset.reason = reason;

if (reason !== 'start') {
  const retry = element('retry');
  retry.textContent = texts.page.retry;
  retry.hidden = false;
  /** @type {number | null} when the button was pressed; the click itself goes on to the app */
  let pressedAt = null;
  const release = (failed) => {
    pressedAt = null;
    retry.textContent = texts.page.retry;
    retry.removeAttribute('aria-disabled');
    if (failed) element('auto').textContent = texts.page.retryFailed;
  };
  retry.addEventListener('click', (event) => {
    if (pressedAt !== null) {
      event.preventDefault();
      return;
    }
    const pressed = performance.now();
    pressedAt = pressed;
    retry.textContent = texts.page.retrying;
    retry.setAttribute('aria-disabled', 'true');
    setTimeout(() => pressedAt === pressed && release(false), RETRY_LIMIT_MS);
  });
  // The app changes only the hash when the asked try failed for the same reason.
  window.addEventListener('hashchange', () => {
    if (pressedAt === null) return;
    setTimeout(() => release(true), Math.max(0, pressedAt + RETRY_VISIBLE_MS - performance.now()));
  });
  element('auto').textContent = texts.page.auto;
  element('auto').hidden = reason === 'crash_loop';
  element('code').textContent = query.get('code') ?? '';
  // The network is back: no need to wait for the next automatic try.
  window.addEventListener('online', () => {
    if (reason !== 'crash_loop') retry.click();
  });
}
if (query.get('platform') === 'win32') {
  element('menu').textContent = texts.page.windowsMenu;
  element('menu').hidden = false;
}
