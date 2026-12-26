/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): what the server said about the own private fight, and who else in sight fights one. Pure: the
 * time (`performance.now()`) is passed in, nothing runs by itself.
 */
import type {
  EncounterFightersMessage,
  EncounterResult,
  EncounterStateMessage,
} from '@ronnage/protocol';
import { Signal } from '../host/signal';

/** The own fight as it runs. */
export interface OwnEncounter {
  readonly id: string;
  /** Entity of the creature, maybe not in sight yet. */
  readonly mob: number;
  /** 1 = the first one of the guide. */
  readonly phase: number;
  readonly phases: number;
  /** Local time at which the creature sits down again. */
  readonly endsAtMs: number;
  /** Local time at which it begins to strike. */
  readonly fightsAtMs: number;
  readonly hurried: boolean;
}

/** What the server tells this soon after `self` was so before the character came (ms). */
export const OLD_NEWS_MS = 2_500;

export type EncounterChange = 'began' | 'phase' | 'hurried' | 'told' | EncounterResult;

/** What others may ask (`ENCOUNTERS`). */
export interface EncountersView {
  own(): OwnEncounter | null;
  /** Characters around who fight something this client does not see. */
  fights(entity: number): boolean;
  /** All of them. */
  others(): readonly number[];
  /** `told` = the same once more (after `self`). With an end `own` is null already, `fight` is the last of it. */
  readonly changed: Signal<[change: EncounterChange, fight: OwnEncounter]>['on'];
}

export class EncounterStore implements EncountersView {
  private fight: OwnEncounter | null = null;
  private around: readonly number[] = [];
  /** `clear` came then: what follows at once is not news. */
  private clearedAtMs = Number.NEGATIVE_INFINITY;
  private readonly change = new Signal<[change: EncounterChange, fight: OwnEncounter]>();
  readonly changed = this.change.on;

  own(): OwnEncounter | null {
    return this.fight;
  }

  fights(entity: number): boolean {
    return this.around.includes(entity);
  }

  others(): readonly number[] {
    return this.around;
  }

  state(message: EncounterStateMessage, nowMs: number): void {
    const { id, mob, phase, phases, preludeMs = 0, remainingMs, result } = message;
    const before = this.fight?.mob === mob ? this.fight : null;
    const fight: OwnEncounter = {
      ...{ id, mob, phase, phases },
      endsAtMs: nowMs + remainingMs,
      fightsAtMs: nowMs + preludeMs,
      hurried: message.hurried === true,
    };
    this.fight = result === undefined ? fight : null;
    if (result !== undefined) this.change.emit(result, fight);
    else if (!before)
      this.change.emit(nowMs - this.clearedAtMs < OLD_NEWS_MS ? 'told' : 'began', fight);
    else if (before.phase !== phase) this.change.emit('phase', fight);
    else if (before.hurried !== fight.hurried) this.change.emit('hurried', fight);
    else this.change.emit('told', fight);
  }

  fighters({ entities }: EncounterFightersMessage): void {
    this.around = entities;
  }

  /** `self`, another room: whatever still counts is told again. No end is announced. */
  clear(nowMs = Number.NEGATIVE_INFINITY): void {
    this.clearedAtMs = nowMs;
    this.fight = null;
    this.around = [];
  }
}
