/**
 * V3 (docs/milestones/V3.md §5, ADR 0097): the own buckles as the server said them last. Nothing is guessed: a step is here when `buckles` came. Pure; the window
 * asks it.
 */
import type { BuckleRejectedMessage, BucklesMessage } from '@ronnage/protocol';
import { Signal } from '../host/signal';

/** What others may ask (`BUCKLES`). */
export interface BucklesView {
  /** Null = the server says nothing about buckles: they are asleep, or `self` has just come. `{}` = none yet. */
  steps(): BucklesMessage['steps'] | null;
  readonly onChange: Signal<[]>['on'];
  /** Who asked for a step hears first why not; true = it says so itself, else it is a notice. One taker, while the feature is created. */
  takeRefusals(taker: (message: BuckleRejectedMessage) => boolean): void;
}

export class BuckleStore implements BucklesView {
  private said: BucklesMessage['steps'] | null = null;
  private readonly change = new Signal<[]>();
  private taker: ((message: BuckleRejectedMessage) => boolean) | null = null;
  readonly onChange = this.change.on;

  steps(): BucklesMessage['steps'] | null {
    return this.said;
  }

  tell({ steps }: BucklesMessage): void {
    this.said = steps;
    this.change.emit();
  }

  takeRefusals(taker: (message: BuckleRejectedMessage) => boolean): void {
    this.taker = taker;
  }

  /** True = somebody says it already. */
  reject(message: BuckleRejectedMessage): boolean {
    return this.taker?.(message) === true;
  }

  /** `self`, another room: whatever still counts is told again. */
  clear(): void {
    if (this.said === null) return;
    this.said = null;
    this.change.emit();
  }
}
