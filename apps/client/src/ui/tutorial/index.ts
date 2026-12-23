/**
 * M4.6 first-steps guide (docs/milestones/M4.6.md §7.9, content/tutorial.yaml): a small,
 * dismissible HUD panel that walks a new character through moving, running, targeting, attacking,
 * the map and the character panel. Progress lives only in this browser, per character
 * (`ronnage.tutorial.v1.<characterId>`); the server knows nothing about it.
 *
 * FINAL CONTRACT (designer): this public surface (what `app.ts`, the world HUD and the settings
 * panel call). Implementation (W4): tutorial-model.ts (step machine), tutorial-session.ts (rules,
 * persistence), tutorial-storage.ts (records), tutorial-panel.ts (texts + DOM).
 */
import type { Tutorial, TutorialPanel } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import type { KeyBindings } from '../../input/keymap';
import type { ClickAttackMode } from '../../settings/settings-schema';
import { createTutorialPanel, tutorialPanelContent } from './tutorial-panel';
import { TUTORIAL_DONE_MS, TutorialSession, type TutorialView } from './tutorial-session';
import { forgetProgress, restartAll, saveProgress, TUTORIAL_PREFIX } from './tutorial-storage';

/** Storage prefix; the full key is `${TUTORIAL_STORAGE_PREFIX}.${characterId}`. */
export const TUTORIAL_STORAGE_PREFIX = TUTORIAL_PREFIX;

/** localStorage or a test fake (`length` + `key` are needed to forget every character). */
export type TutorialStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
>;

/** The guide baked into the build (`__TUTORIAL__`), null outside a Vite build or without one. */
export function bakedTutorial(): Tutorial | null {
  return typeof __TUTORIAL__ === 'undefined' ? null : __TUTORIAL__;
}

/** What the game tells the guide (`app.ts` calls these; cheap no-ops while no step waits for them). */
export interface TutorialEvents {
  /** The own drawn figure moved `distanceM` since the last call; `running` = server says running. */
  moved(distanceM: number, running: boolean): void;
  /** M4.16: a dialogue with a person opened. */
  talked(): void;
  /** A target was selected (click or Tab). */
  targetSelected(): void;
  /** The server confirmed an auto-attack. */
  autoAttackStarted(): void;
  /** The zone map or the character panel was opened. */
  panelOpened(panel: TutorialPanel): void;
}

export interface TutorialHud extends TutorialEvents {
  /** Root element; the world HUD mounts it once (`WorldHud.mountTutorial`). */
  readonly element: HTMLElement;
  /**
   * Entering the world with a character: loads its progress and shows the panel when the stored
   * progress (same `tutorial.version`) is unfinished and not dismissed; without stored progress
   * only when `level <= auto_start_max_level` (then progress is stored at once, so a later
   * level-up does not hide it). A restarted guide shows at any level.
   */
  start(characterId: string, level: number): void;
  /** Leaving the world: hides the panel (progress is already stored). */
  stop(): void;
  /** Starts over from step 1 for the current character and shows the panel (settings button). */
  restart(): void;
  /** Key bindings, the click-attack mode or the way of running changed: re-render the step text (M4.8). */
  refreshKeys(): void;
  dispose(): void;
}

export interface TutorialHudOptions {
  tutorial: Tutorial | null;
  t: Translate;
  /** null = memory only (blocked storage). */
  storage: TutorialStorage | null;
  /** Current key bindings (settings), read when rendering a step. */
  bindings: () => KeyBindings;
  /** M4.8: current `controls.clickAttack` (attack step text); default `instant`. */
  clickAttack?: () => ClickAttackMode;
  /** M4.16: current `controls.alwaysRun` (run step text); default true. */
  alwaysRun?: () => boolean;
  /** M4.14: is this panel open now? An `open_panel` step that starts with it open is done at once. */
  panelOpen?: (panel: TutorialPanel) => boolean;
  /** The player hid the guide (the app shows `ui.tutorial.dismissed_notice`). */
  onDismissed?: () => void;
}

/**
 * The guide HUD: a session (rules, storage) plus the DOM panel. The "done" message hides itself
 * after `TUTORIAL_DONE_MS`.
 */
export function createTutorialHud(options: TutorialHudOptions): TutorialHud {
  const { tutorial, t, bindings } = options;
  let doneTimer: ReturnType<typeof setTimeout> | null = null;
  const clearDoneTimer = () => {
    if (doneTimer !== null) clearTimeout(doneTimer);
    doneTimer = null;
  };
  let view: TutorialView = { kind: 'hidden' };
  const render = () =>
    panel.render(
      tutorialPanelContent(
        tutorial,
        view,
        session.progress,
        t,
        bindings(),
        options.clickAttack?.() ?? 'instant',
        options.alwaysRun?.() ?? true,
      ),
    );
  const session: TutorialSession = new TutorialSession({
    tutorial,
    storage: options.storage,
    onChange(next) {
      view = next;
      clearDoneTimer();
      if (next.kind === 'done') doneTimer = setTimeout(() => session.doneShown(), TUTORIAL_DONE_MS);
      render();
    },
    ...(options.onDismissed ? { onDismissed: options.onDismissed } : {}),
    ...(options.panelOpen ? { panelOpen: options.panelOpen } : {}),
  });
  const panel = createTutorialPanel(() => session.dismiss());

  return {
    element: panel.element,
    start: (characterId, level) => session.start(characterId, level),
    stop: () => session.stop(),
    restart: () => session.restart(),
    refreshKeys: () => {
      if (view.kind === 'step') render();
    },
    dispose: () => {
      clearDoneTimer();
      session.stop();
      panel.element.remove();
    },
    moved: (distanceM, running) => session.event({ type: 'moved', distanceM, running }),
    talked: () => session.event({ type: 'talk' }),
    targetSelected: () => session.event({ type: 'target' }),
    autoAttackStarted: () => session.event({ type: 'auto_attack' }),
    panelOpened: (which) => session.event({ type: 'open_panel', panel: which }),
  };
}

/**
 * Settings button outside the world (or for another character): forgets the stored progress of
 * `characterId`, or of every character when null, so the guide shows again on the next entry
 * (also above `auto_start_max_level`). With a character id the record becomes a fresh, restarted
 * one (of the baked tutorial version; without a baked guide it is just removed); with null every
 * record is removed and the restart-all marker set (tutorial-storage.ts).
 */
export function restartTutorial(storage: TutorialStorage | null, characterId: string | null): void {
  if (characterId === null) {
    restartAll(storage);
    return;
  }
  const tutorial = bakedTutorial();
  if (!tutorial) {
    forgetProgress(storage, characterId);
    return;
  }
  saveProgress(storage, characterId, {
    version: tutorial.version,
    done: [],
    dismissed: false,
    restarted: true,
  });
}
