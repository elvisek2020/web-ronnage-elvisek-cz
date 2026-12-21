/**
 * M4.6 (docs/milestones/M4.6.md §7.7): the "Spustit průvodce znovu" button of the settings panel
 * calls the app through this one registered handler. The settings panel is opened by the shell
 * (`openShellPanel`, title screen and game menu) without knowing the world; the app registers the
 * handler once (in the world it restarts the current character's guide, outside it forgets the
 * stored progress of every character).
 */

let handler: (() => void) | null = null;

/** The app's restart action; null removes it (the button is then disabled). */
export function setTutorialRestartHandler(next: (() => void) | null): void {
  handler = next;
}

/** True when a restart action is registered. */
export function canRestartTutorial(): boolean {
  return handler !== null;
}

/** Runs the registered restart action; false when there is none. */
export function restartTutorialFromSettings(): boolean {
  if (!handler) return false;
  handler();
  return true;
}
