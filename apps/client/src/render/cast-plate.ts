/**
 * R2.1 (docs/milestones/R2.md §6.3): the bar of a cast under the name of whoever casts: gold with a notch = an interrupt breaks
 * it, grey with a lock = nothing does. It hangs below the plate, so the name never moves. Look: ui/styles/fights.css.
 */
import { icon } from '../ui/icons';

/** The state lags a tick behind the end of a cast (ms). */
const GRACE_MS = 300;

export interface CastingBody {
  /** Skill, '' = nothing. */
  readonly casting: string;
  readonly castMs: number;
  readonly dead: boolean;
}

export class CastPlate {
  private readonly bar = document.createElement('span');
  private readonly fill = document.createElement('span');
  private casting = '';
  private castMs = 0;
  private sinceMs = 0;
  private shown = false;

  constructor(plate: HTMLElement) {
    this.bar.className = 'cast-plate';
    this.bar.setAttribute('aria-hidden', 'true');
    this.bar.hidden = true;
    this.fill.className = 'cast-plate__fill';
    const track = document.createElement('span');
    track.className = 'cast-plate__track';
    track.append(this.fill);
    this.bar.append(track, icon('lock', 'icon cast-plate__lock'));
    plate.append(this.bar);
  }

  /** The state of the body, with every change of it. */
  set({ casting, castMs, dead }: CastingBody, interruptible: boolean, nowMs: number): void {
    const now = dead ? '' : casting;
    if (now === this.casting && (now === '' || castMs === this.castMs)) return;
    this.casting = now;
    this.castMs = castMs;
    this.sinceMs = nowMs;
    // One that is over keeps its colour until it hides.
    if (now !== '') this.bar.classList.toggle('cast-plate--gold', interruptible);
  }

  /** Every frame; `near` = close enough to have one. */
  update(nowMs: number, near: boolean): void {
    const passed = nowMs - this.sinceMs;
    const shown =
      near && this.casting !== '' && this.castMs > 0 && passed <= this.castMs + GRACE_MS;
    if (shown !== this.shown) this.bar.hidden = !shown;
    this.shown = shown;
    if (shown) {
      const share = Math.min(Math.max(passed / this.castMs, 0), 1);
      this.fill.style.setProperty('--cast', share.toFixed(3));
    }
  }
}
