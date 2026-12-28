/**
 * A fight that began with a skill goes on (docs/modules/client-mouse.md, „Boj začatý dovedností“): once a skill of the player has
 * landed and he attacks nobody, the client sends one `attack` on the same creature, as if he had pressed the attack key. Whoever
 * attacked before needs nothing of it, the server takes the attack up again by itself. Pure: the feature gives it the messages,
 * the intents and the time.
 */
import type { IntentKind } from '../../host/intents';

/** The server may say in the same breath (ms) that the attack goes on, and then nothing is missing. */
export const BREATH_MS = 150;
/** Keys that were held when the skill landed: whoever lets go of them by then (ms) stays in the fight. */
export const KEYS_MS = 1500;
/** The first blow of a fight and the word of the server that it is one may come in this order, too (ms). */
const SETTLE_MS = 500;

export interface OpenerDeps {
  /** The own character is alive. */
  on(): boolean;
  now(): number;
  target(): number | null;
  steering(): boolean;
  /** Casts something, also for a friend: an attack would break it. */
  casting(): boolean;
  /** The server says that blows fall or fell a moment ago. */
  fighting(): boolean;
  /** `near` = the attack makes nobody run, `far` = it would, null = dead or gone. */
  reach(id: number): 'near' | 'far' | null;
  attack(id: number): void;
}

export class Opener {
  /** Whom the last skill on an enemy was meant for, until it lands. */
  private aimed: number | null = null;
  private landed: {
    readonly id: number;
    readonly atMs: number;
    /** The movement keys were held then. */
    readonly onTheRun: boolean;
  } | null = null;
  /** Target of the running auto-attack, as the server says. */
  private running: number | null = null;

  constructor(private readonly deps: OpenerDeps) {}

  /** An own intent went out. */
  intent(kind: IntentKind): void {
    switch (kind) {
      case 'skill':
        this.aimed = this.deps.target();
        this.landed = null;
        return;
      case 'cast':
        // What landed meanwhile was the last wave of the skill before it.
        this.landed = null;
        return;
      // Part of a skill that was told already, or no plan of its own.
      case 'skill_walk':
      case 'stand_up':
        return;
      case 'steer':
        // Letting go of the keys, or another way of those that were held all along; `frame` sees how long.
        if (!this.deps.steering() || this.landed?.onTheRun) return;
        break;
      default:
    }
    this.reset();
  }

  autoAttack(target: number | null): void {
    this.running = target;
    if (target !== null) this.reset();
  }

  /** Blows of own skills in one message. */
  struck(ids: readonly number[]): void {
    const { aimed, deps, running } = this;
    if (aimed === null || !ids.includes(aimed)) return;
    this.aimed = null;
    if (running === null) {
      this.landed = { id: aimed, atMs: deps.now(), onTheRun: deps.steering() };
    }
  }

  frame(nowMs: number): void {
    const { deps, landed } = this;
    if (!landed) return;
    const { id, atMs, onTheRun } = landed;
    const reach = deps.on() && deps.target() === id ? deps.reach(id) : null;
    const age = nowMs - atMs;
    // Dead, gone, another target or `Esc`; or the creature gave up before it was here.
    if (reach === null || (age > SETTLE_MS && !deps.fighting())) this.landed = null;
    else if (age < BREATH_MS || deps.casting()) return;
    else if (deps.steering()) {
      if (!onTheRun || age > KEYS_MS) this.landed = null;
    } else if (reach === 'near') {
      this.landed = null;
      deps.attack(id);
    }
  }

  /** Died, another room, or the player has other plans. */
  reset(): void {
    this.aimed = null;
    this.landed = null;
  }
}
