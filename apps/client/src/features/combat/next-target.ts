/**
 * The own target died and somebody else attacks the character: the client selects him (`target`) and goes on attacking
 * (`attack`) when the player did, as if he had pressed Tab and the attack key (docs/modules/client-mouse.md, „Další
 * útočník“). Pure: the feature gives it the messages, the intents and the time. The server judges both messages as ever.
 */
import type { AutoAttackMessage } from '@ronnage/protocol';
import type { IntentKind } from '../../host/intents';

/** So long after a kill (ms) an attacker who comes is still selected. */
export const COMING_MS = 5000;
/** How often (ms) somebody is looked for meanwhile. */
const LOOK_MS = 100;
/** The first blow of a fight and the word of the server that it is one may come in this order, too (ms). */
const SETTLE_MS = 500;
/** By then (ms) it is known whether a pickup makes the character walk: the server ends the attack and sends a `path`. */
const PICKUP_MS = 1000;

/** What the player was doing when his target died. */
export interface Doing {
  /** His last intent about this target was `attack` or a skill on it, and nothing has ended that. */
  readonly engaged: boolean;
  /** He turned to something else after it: a walk by click, stop, sitting, travelling, a person, a drop. */
  readonly left: boolean;
  /** The movement keys are held. */
  readonly steering: boolean;
}

/** `attack` = select the next attacker and go on, `select` = only select him, `none` = the player has other plans. */
export function nextStep({ engaged, left, steering }: Doing): 'attack' | 'select' | 'none' {
  if (left) return 'none';
  // An attack would stop a character on the run; the next skill needs the target all the same.
  return engaged && !steering ? 'attack' : 'select';
}

export interface NextTargetDeps {
  /** The setting is on and the character alive. */
  on(): boolean;
  now(): number;
  target(): number | null;
  steering(): boolean;
  helping(): boolean;
  /** The server says that blows fall or fell a moment ago. */
  fighting(): boolean;
  /** Creatures that attack the own character, the best one first (`attackerOrder`), but none of `without`. */
  attackers(without: ReadonlyMap<number, unknown>): readonly number[];
  /** It is a creature, alive or dead, and not gone yet. */
  hasBody(id: number): boolean;
  /** Attacks the own character from so near that nobody has to run to it, or is on its way; null = it does not attack. */
  reach(id: number): 'near' | 'far' | null;
  select(id: number): void;
  attack(id: number): void;
}

/** After a kill: somebody may still come. */
interface Watch {
  readonly dead: number;
  readonly sinceMs: number;
  /** It is still the same fight. */
  fight: boolean;
  attack: boolean;
}

export class NextTarget {
  /** Attacked by the player, with a skill or without. */
  private engaged: number | null = null;
  /** The target he turned away from. */
  private left: number | null = null;
  /** The server has ended his attack since then: one that starts now is no late answer. */
  private ended = false;
  /** Target of the running auto-attack, as the server says. */
  private running: number | null = null;
  private pickupAtMs = Number.NEGATIVE_INFINITY;
  private watch: Watch | null = null;
  /** Selected already; the attack waits until he is here and a cast for a friend is over. */
  private waiting: { readonly id: number; readonly sinceMs: number } | null = null;
  private lookedAtMs = Number.NEGATIVE_INFINITY;
  /** Killed a moment ago; the state may still have them alive. */
  private readonly fallen = new Map<number, number>();

  constructor(private readonly deps: NextTargetDeps) {}

  /** An own intent went out. */
  intent(kind: IntentKind): void {
    const { deps } = this;
    switch (kind) {
      case 'attack':
      case 'skill':
        this.engaged = deps.target();
        this.left = null;
        this.pickupAtMs = Number.NEGATIVE_INFINITY;
        this.rest();
        return;
      // Parts of a skill that was told already.
      case 'skill_walk':
      case 'cast':
        return;
      case 'steer':
        this.engaged = null;
        this.waiting = null;
        if (this.watch) this.watch.attack = false;
        if (this.watch?.fight === false) this.watch = null;
        return;
      case 'approach':
        // A drop at hand ends nothing, one farther away does: the server will say so.
        if (this.waiting === null && this.watch?.fight !== true) {
          if (this.engaged === null || this.engaged !== deps.target()) break;
          // The start of an attack that is still on its way tells that it goes on.
          if (this.running !== this.engaged) this.engaged = null;
        }
        this.pickupAtMs = deps.now();
        return;
      default:
    }
    this.leave();
  }

  autoAttack({ target, reason }: AutoAttackMessage): void {
    if (target !== null) {
      // R2.1: he only walked out of a mark, the server takes the attack up again (docs/milestones/R2.md §2.3).
      if (this.ended && target === this.left) this.left = null;
      // Also one that runs on after a reconnection.
      if (target === this.deps.target() && target !== this.left) this.engaged = target;
    } else if (reason === 'command' && this.pickedUp()) this.leave();
    else if (reason === 'target_lost' && this.engaged === this.running) this.engaged = null;
    this.ended = target === null;
    this.running = target;
  }

  /** The server walks the character: to a drop, when that was his last wish and nobody is attacked. */
  path(): void {
    if (this.pickedUp() && (this.watch !== null || this.waiting !== null)) this.leave();
  }

  /** These creatures died in one tick, whoever killed them. */
  killed(ids: readonly number[]): void {
    const { deps } = this;
    const now = deps.now();
    for (const [id, atMs] of this.fallen) if (now - atMs > COMING_MS) this.fallen.delete(id);
    for (const id of ids) this.fallen.set(id, now);
    const target = deps.target();
    if (target === null || !ids.includes(target) || !deps.on() || !deps.hasBody(target)) return;
    const step = nextStep({
      engaged: this.engaged === target || this.waiting?.id === target,
      left: this.left === target,
      steering: deps.steering(),
    });
    this.engaged = null;
    this.rest();
    if (step === 'none') return;
    const attack = step === 'attack';
    this.watch = { dead: target, sinceMs: now, fight: attack || deps.fighting(), attack };
    this.look(now);
    // Nobody fights the player: it was only somebody he looked at.
    if (this.watch?.fight === false) this.watch = null;
  }

  frame(nowMs: number): void {
    const { deps } = this;
    const target = deps.target();
    if (this.left !== null && target !== this.left) this.left = null;
    // `Esc` ends the attack; looking at the same one again does not begin it.
    if (target === null) this.engaged = null;
    this.await(nowMs);
    if (this.watch && nowMs - this.lookedAtMs >= LOOK_MS) this.look(nowMs);
  }

  /** The own character died; the state may still call it alive for a moment. */
  died(): void {
    this.reset();
    this.leave();
  }

  /** Another room, `self`: nothing before it counts. */
  reset(): void {
    this.engaged = null;
    this.left = null;
    this.running = null;
    this.pickupAtMs = Number.NEGATIVE_INFINITY;
    this.rest();
    this.fallen.clear();
  }

  private look(nowMs: number): void {
    const { deps, watch } = this;
    if (!watch) return;
    this.lookedAtMs = nowMs;
    if (nowMs - watch.sinceMs > SETTLE_MS && !deps.fighting()) {
      watch.fight = false;
      watch.attack = false;
    }
    if (!this.goesOn(watch, nowMs)) {
      this.watch = null;
      return;
    }
    if (this.pickedUp()) return;
    const [next] = deps.attackers(this.fallen);
    if (next === undefined) return;
    this.watch = null;
    this.left = null;
    deps.select(next);
    if (!watch.attack || deps.steering()) return;
    this.waiting = { id: next, sinceMs: nowMs };
    this.await(nowMs);
  }

  /** Nobody runs to an attacker who comes anyway, or who gives up on the way: he would lead the character off its place. */
  private await(nowMs: number): void {
    const { deps, waiting } = this;
    if (!waiting) return;
    const { id, sinceMs } = waiting;
    if (!deps.on() || deps.target() !== id) this.waiting = null;
    else if (deps.helping() || this.pickedUp()) return;
    else if (deps.reach(id) === 'near') this.goFor(id);
    // The fight is over before he is here.
    else if (nowMs - sinceMs > SETTLE_MS && !deps.fighting()) this.waiting = null;
  }

  private goesOn({ dead, sinceMs, fight }: Watch, nowMs: number): boolean {
    const { deps } = this;
    if (!deps.on() || nowMs - sinceMs > COMING_MS) return false;
    // Away from the fight with the keys.
    if (!fight && nowMs > sinceMs && deps.steering()) return false;
    const target = deps.target();
    // Without a target while the body still lies there: the player has cleared it (`Esc`).
    return target === dead || (target === null && !deps.hasBody(dead));
  }

  private goFor(id: number): void {
    this.waiting = null;
    this.deps.attack(id);
    // The message may have to wait for its turn (`AttackIntentSender`).
    this.engaged = id;
  }

  private pickedUp(): boolean {
    return this.deps.now() - this.pickupAtMs < PICKUP_MS;
  }

  private leave(): void {
    this.engaged = null;
    this.left = this.deps.target();
    this.ended = false;
    this.rest();
  }

  private rest(): void {
    this.watch = null;
    this.waiting = null;
  }
}
