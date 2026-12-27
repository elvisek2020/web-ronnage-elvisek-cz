/**
 * M6.1 (docs/milestones/M6-UI.md §6): the quest mark above a person: the drawing of `questMark` in the
 * head row of the plate, smaller with the distance, alone from 40 to 60 m where the plate itself is
 * not shown. Motion (sway, glow) is CSS only and stops for reduced motion and on `low`.
 */
import type { PlateSign } from '../npc/contracts';
import { gradients, lessonMark, questMark } from '../ui/ledger';
import '../ui/ledger/ledger.css';
import '../ui/styles/quest-marks.css';

/** A mark shows this far (m), the plate under it only up to the nameplate distance. */
export const MARK_VIEW_M = 60;
/** Full size up to here (m), then smaller down to `MARK_FAR_SCALE` at `MARK_VIEW_M`. */
const MARK_NEAR_M = 12;
export const MARK_FAR_SCALE = 0.7;
/** The scale is written in steps: a walk must not write a style every frame. */
const SCALE_STEP = 0.02;

/** Size of a mark seen from `distance` metres (1 → 0.7). Pure. */
export function markScale(distance: number): number {
  const share = Math.min(1, Math.max(0, (distance - MARK_NEAR_M) / (MARK_VIEW_M - MARK_NEAR_M)));
  return 1 - (1 - MARK_FAR_SCALE) * Math.round(share / SCALE_STEP) * SCALE_STEP;
}

/** The gradients the drawings refer to by id; the windows bring their own only while they exist. */
function provideGradients(): void {
  if (document.getElementById?.('rl-gold-leaf')) return;
  document.body?.append(gradients());
}

export class PlateMark {
  readonly element: HTMLElement;
  private kind: PlateSign | null = null;
  private still = false;
  private scale = 1;

  constructor() {
    this.element = document.createElement('span');
    this.element.className = 'npc-mark';
    this.element.hidden = true;
  }

  get shown(): PlateSign | null {
    return this.kind;
  }

  /** True when the drawing changed. */
  set(kind: PlateSign | null): boolean {
    if (kind === this.kind) return false;
    this.kind = kind;
    this.element.hidden = kind === null;
    if (kind === null) this.element.replaceChildren();
    else {
      provideGradients();
      this.element.className = `npc-mark npc-mark--${kind}`;
      this.element.classList.toggle('npc-mark--still', this.still);
      this.element.replaceChildren(kind === 'lesson' ? lessonMark() : questMark(kind));
    }
    return true;
  }

  /** `low`: no motion. */
  setStill(still: boolean): void {
    this.still = still;
    this.element.classList.toggle('npc-mark--still', still);
  }

  setDistance(distance: number): void {
    const scale = markScale(distance);
    if (this.kind === null || scale === this.scale) return;
    this.scale = scale;
    this.element.style.setProperty('--mark-scale', scale.toFixed(2));
  }
}
