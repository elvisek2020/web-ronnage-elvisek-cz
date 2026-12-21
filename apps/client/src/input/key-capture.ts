/**
 * M4.5: a key capture in progress (rebinding UI, docs/milestones/M4.5.md §7.7). While it is
 * active, the global Esc handler (`escape-key.ts`) leaves Escape alone, so the capture (its own
 * capture-phase listener) can use Esc to cancel instead of closing the settings overlay.
 */
let captures = 0;

/** Marks a capture as active; call the returned function exactly once when it ends. */
export function beginKeyCapture(): () => void {
  captures += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    captures -= 1;
  };
}

export function isKeyCaptureActive(): boolean {
  return captures > 0;
}
