/** The screen stays on while somebody plays (docs/modules/client-touch.md „Obrazovka nezhasne“). */
import type { TouchPart } from './part';

/** Without a touch for this long the tablet may sleep as it is used to. */
export const IDLE_MS = 10 * 60_000;

export const wakeLock: TouchPart = () => {
  let lock: WakeLockSentinel | null = null;
  let asking = false;
  let gone = false;
  let touchedMs = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const release = () => {
    void lock?.release().catch(() => undefined);
    lock = null;
  };
  const rest = () => {
    timer = null;
    const leftMs = touchedMs + IDLE_MS - Date.now();
    if (leftMs > 0) timer = setTimeout(rest, leftMs);
    else release();
  };
  const ask = async () => {
    if (gone || asking || document.hidden || (lock && !lock.released)) return;
    // Old Safari has none.
    const locks = (navigator as { readonly wakeLock?: WakeLock }).wakeLock;
    if (!locks) return;
    asking = true;
    // Refused (no tap yet, low battery): the screen goes dark as everywhere else.
    lock = await locks.request('screen').catch(() => null);
    asking = false;
    if (gone) release();
    else if (lock && timer === null) rest();
  };

  const onTouch = () => {
    touchedMs = Date.now();
    if (!lock || lock.released) void ask();
  };
  // The system takes the lock back with the page; without a touch before, it is not asked again for nothing.
  const onVisible = () => {
    if (Date.now() - touchedMs < IDLE_MS) void ask();
  };
  window.addEventListener('pointerup', onTouch, true);
  window.addEventListener('keydown', onTouch, true);
  document.addEventListener('visibilitychange', onVisible);
  // Made at the entry, or with the first finger in the middle of a visit: somebody plays in both cases.
  void ask();

  return {
    selfReady: () => void ask(),
    dispose() {
      gone = true;
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener('pointerup', onTouch, true);
      window.removeEventListener('keydown', onTouch, true);
      document.removeEventListener('visibilitychange', onVisible);
      release();
    },
  };
};
