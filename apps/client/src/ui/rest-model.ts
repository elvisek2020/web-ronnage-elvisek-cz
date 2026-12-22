/**
 * M4.8 (docs/milestones/M4.8.md §7.2, §7.5, ADR 0025): pure view models of resting in the world
 * HUD (the "Sednout si" / "Vstát" button and the "Odpočíváš (regenerace ×N)" indicator) and the
 * client side of the `sit` rate limit. The posture always comes from the server (`sit_state`); the
 * client never predicts it. Tested in node.
 */
import type { SitChangeReason, SitStateMessage } from '@ronnage/protocol';

/** Presses of the `sit` key / button / chat command closer than this are ignored (limit 2/s). */
export const SIT_PRESS_GAP_MS = 500;

export interface RestButtonModel {
  /** `ui.rest.sit` or `ui.rest.stand`. */
  labelKey: string;
  /** Dead (or not in the world yet): the button cannot be used. */
  disabled: boolean;
  /** `aria-pressed`: the character sits. */
  pressed: boolean;
}

/** The button by the last `sit_state` (null = none yet, i.e. standing). */
export function restButtonModel(state: SitStateMessage | null, dead: boolean): RestButtonModel {
  const sitting = state?.sitting === true && !dead;
  return {
    labelKey: sitting ? 'ui.rest.stand' : 'ui.rest.sit',
    disabled: dead || state === null,
    pressed: sitting,
  };
}

/** The indicator text while seated (null = hidden); the factor comes from the message. */
export function restIndicatorModel(
  state: SitStateMessage | null,
): { key: string; params: { factor: number } } | null {
  if (state?.sitting !== true) return null;
  return { key: 'ui.rest.indicator', params: { factor: state.regenFactor } };
}

/** The `sit` payload a press sends: the opposite of the last known posture. */
export function sitRequest(state: SitStateMessage | null): { sit: boolean } {
  return { sit: state?.sitting !== true };
}

/** Notice for a change of the posture (M4.8: only being stood up by an attack is announced). */
export function sitChangeNotice(
  reason: SitChangeReason | undefined,
  sitting: boolean,
): string | null {
  return !sitting && reason === 'attacked' ? 'ui.rest.stood_up_attacked' : null;
}

/**
 * Client side of the 2/s limit: a press within `SIT_PRESS_GAP_MS` of the last accepted one is
 * ignored. Pure: time is passed in.
 */
export class SitPressGate {
  private lastMs = Number.NEGATIVE_INFINITY;

  /** True when the press may be sent now (then it counts as the last one). */
  accept(nowMs: number): boolean {
    if (nowMs - this.lastMs < SIT_PRESS_GAP_MS) return false;
    this.lastMs = nowMs;
    return true;
  }

  reset(): void {
    this.lastMs = Number.NEGATIVE_INFINITY;
  }
}
