/**
 * M4.6 first-steps guide: one character's guide session without DOM (docs/milestones/M4.6.md
 * §7.9). Owns the auto-start rules, persistence and the step machine of tutorial-model.ts; the HUD
 * (index.ts) renders its `view` and runs the 6 s timer of the "done" message.
 */
import type { Tutorial, TutorialPanel } from '@ronnage/content-schema';
import {
  applyEvent,
  currentStepIndex,
  dismiss,
  freshProgress,
  initialState,
  isActive,
  type TutorialEvent,
  type TutorialProgress,
  type TutorialState,
} from './tutorial-model';
import {
  loadProgress,
  restartAllPending,
  saveProgress,
  type TutorialKeyValueStorage,
} from './tutorial-storage';

/** What the panel shows. */
export type TutorialView =
  | { kind: 'hidden' }
  | { kind: 'step'; stepIndex: number }
  /** The last step was just completed (shown for `TUTORIAL_DONE_MS`, then hidden). */
  | { kind: 'done' };

/** How long the "done" message stays (ms). */
export const TUTORIAL_DONE_MS = 6000;

export interface TutorialSessionOptions {
  tutorial: Tutorial | null;
  storage: TutorialKeyValueStorage | null;
  /** Called after every change of `view` (also when only the step changed). */
  onChange?: (view: TutorialView) => void;
  onDismissed?: () => void;
  /** M4.14: is this panel open now? An `open_panel` step that starts with it open is done at once. */
  panelOpen?: (panel: TutorialPanel) => boolean;
}

const HIDDEN: TutorialView = { kind: 'hidden' };

export class TutorialSession {
  private readonly tutorial: Tutorial | null;
  private readonly storage: TutorialKeyValueStorage | null;
  private readonly onChange: ((view: TutorialView) => void) | undefined;
  private readonly onDismissed: (() => void) | undefined;
  private readonly panelOpen: ((panel: TutorialPanel) => boolean) | undefined;
  /**
   * Records the storage refused (blocked storage, quota): kept for this page's lifetime. A record
   * the storage accepted is always read back from the storage (the settings may have reset it).
   */
  private readonly memory = new Map<string, TutorialProgress>();
  private characterId: string | null = null;
  private state: TutorialState | null = null;
  private currentView: TutorialView = HIDDEN;

  constructor(options: TutorialSessionOptions) {
    this.tutorial = options.tutorial;
    this.storage = options.storage;
    this.onChange = options.onChange;
    this.onDismissed = options.onDismissed;
    this.panelOpen = options.panelOpen;
  }

  get view(): TutorialView {
    return this.currentView;
  }

  /** Progress of the running session (tests, debugging); null outside the world. */
  get progress(): TutorialProgress | null {
    return this.state?.progress ?? null;
  }

  /** Metres accumulated for the current distance step. */
  get distanceM(): number {
    return this.state?.distanceM ?? 0;
  }

  /** See `TutorialHud.start` (index.ts) for the rules. */
  start(characterId: string, level: number): void {
    this.characterId = characterId;
    this.state = null;
    const tutorial = this.tutorial;
    if (!tutorial) return this.setView(HIDDEN);
    let progress =
      this.memory.get(characterId) ?? loadProgress(this.storage, characterId, tutorial.version);
    if (progress && progress.version !== tutorial.version) progress = null;
    if (!progress) {
      const restartAll = restartAllPending(this.storage);
      if (!restartAll && !(level <= tutorial.auto_start_max_level)) return this.setView(HIDDEN);
      progress = freshProgress(tutorial, restartAll);
      this.persist(characterId, progress);
    }
    this.state = initialState(progress);
    this.setView(this.stepView());
  }

  stop(): void {
    this.characterId = null;
    this.state = null;
    this.setView(HIDDEN);
  }

  /** Starts over from step 1 for the current character (no-op outside the world). */
  restart(): void {
    const tutorial = this.tutorial;
    if (!tutorial || this.characterId === null) return;
    const progress = freshProgress(tutorial, true);
    this.persist(this.characterId, progress);
    this.state = initialState(progress);
    this.setView(this.stepView());
  }

  /** The player hid the guide. */
  dismiss(): void {
    if (!this.state || this.characterId === null) return;
    const wasVisible = this.currentView.kind === 'step';
    this.state = dismiss(this.state);
    this.persist(this.characterId, this.state.progress);
    this.setView(HIDDEN);
    if (wasVisible) this.onDismissed?.();
  }

  /** The "done" message has been shown long enough. */
  doneShown(): void {
    if (this.currentView.kind === 'done') this.setView(HIDDEN);
  }

  event(event: TutorialEvent): void {
    const tutorial = this.tutorial;
    const state = this.state;
    if (!tutorial || !state || this.characterId === null) return;
    if (this.currentView.kind !== 'step') return;
    const outcome = applyEvent(tutorial, state, event);
    if (outcome.state === state) return;
    this.state = outcome.state;
    if (outcome.completed === null) return; // distance only: nothing to store or redraw
    this.persist(this.characterId, outcome.state.progress);
    this.setView(outcome.finished ? { kind: 'done' } : this.stepView());
  }

  private stepView(): TutorialView {
    const tutorial = this.tutorial;
    const state = this.state;
    if (!tutorial || !state || !isActive(tutorial, state.progress)) return HIDDEN;
    return { kind: 'step', stepIndex: currentStepIndex(tutorial, state.progress) };
  }

  private persist(characterId: string, progress: TutorialProgress): void {
    if (saveProgress(this.storage, characterId, progress)) this.memory.delete(characterId);
    else this.memory.set(characterId, progress);
  }

  private setView(view: TutorialView): void {
    this.currentView = view;
    this.onChange?.(view);
    // Always the last statement of the callers, so the event below starts from a settled state.
    const trigger =
      view.kind === 'step' ? this.tutorial?.steps[view.stepIndex]?.trigger : undefined;
    if (trigger?.type === 'open_panel' && this.panelOpen?.(trigger.panel)) {
      this.event({ type: 'open_panel', panel: trigger.panel });
    }
  }
}
