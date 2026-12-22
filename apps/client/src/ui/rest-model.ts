/**
 * M4.8 (docs/milestones/M4.8.md §7.2, §7.5, ADR 0025): pure view models of resting in the world
 * HUD (the "Sednout si" / "Vstát" button), the client side of the `sit` rate limit and (M4.9) the
 * seated nameplate label and the "stand up first" notice and gate. The posture always comes from
 * the server (`sit_state`); the client never predicts it. Tested in node.
 */
import {
  SIT_STAND_FIRST_I18N_KEY,
  type SitChangeReason,
  type SitStateMessage,
} from '@ronnage/protocol';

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

/**
 * M4.9 (docs/milestones/M4.9.md §5.2): the status line above a seated character's name on its
 * nameplate: `ui.rest.label_self` ("Odpočíváš") for the own character, `ui.rest.label_other`
 * ("Odpočívá") for other players; null while standing or dead. Input is `PlayerSnapshot.sitting`
 * (public `PlayerState.sitting`), so the own label follows the same state others see.
 */
export function sittingLabelKey(sitting: boolean, dead: boolean, self: boolean): string | null {
  if (!sitting || dead) return null;
  return self ? 'ui.rest.label_self' : 'ui.rest.label_other';
}

/** M4.9 (§5.3): i18n key of a "stand up first" refusal (server `i18nKey` or local block). */
export const SIT_STAND_FIRST_KEY = SIT_STAND_FIRST_I18N_KEY;

/**
 * M4.9 (§5.3): the notice shown when a movement intent is refused because the character sits:
 * `ui.rest.stand_first {key}` ("Nejdřív vstaň (V).") with the bound `sit` key, or the server's
 * plain `error.sit_stand_first` ("Nejdřív vstaň.") when the action is unbound (`keyText` null).
 * `StandFirstHintGate` below decides when it may show.
 */
export function standFirstNotice(keyText: string | null): {
  key: string;
  params?: { key: string };
} {
  return keyText === null
    ? { key: SIT_STAND_FIRST_I18N_KEY }
    : { key: 'ui.rest.stand_first', params: { key: keyText } };
}

/**
 * M4.9 (§5.3): the client treats the character as seated for movement (ground and minimap clicks
 * send no `move_to`, the movement keys no `steer`) while the last `sit_state` says seated and no
 * `sit {sit: false}` was sent since (`standPending`; commands keep their order on the server, so a
 * click right after V must go out). The server decides either way.
 */
export function seatedForMovement(state: SitStateMessage | null, standPending: boolean): boolean {
  return state?.sitting === true && !standPending;
}

/** M4.9 (§5.3): the stand-first hint shows at most once per this gap (ms). */
export const STAND_FIRST_HINT_GAP_MS = 1500;

/**
 * M4.9 (§5.3): burst gate of the stand-first hint. A refused click, a refusal from the server or
 * a held movement key while seated shows the hint at most once per `STAND_FIRST_HINT_GAP_MS`;
 * the movement keys trigger it once per press burst: keys held while the character was still
 * standing (or held on since the last hint) do not count until every movement key was released.
 * Pure: time is passed in.
 */
export class StandFirstHintGate {
  private lastMs = Number.NEGATIVE_INFINITY;
  /** The movement keys were released since their last trigger (or since standing). */
  private keysArmed = true;

  /** A refused click or a server refusal: true when the hint may show now. */
  accept(nowMs: number): boolean {
    if (nowMs - this.lastMs < STAND_FIRST_HINT_GAP_MS) return false;
    this.lastMs = nowMs;
    return true;
  }

  /**
   * Every frame: `held` = any movement key is held, `seated` = the character sits for movement.
   * True when the hint shows now (the first frame of a new key burst while seated).
   */
  keys(nowMs: number, held: boolean, seated: boolean): boolean {
    if (!held) {
      this.keysArmed = true;
      return false;
    }
    if (!seated) {
      // Walking with the keys: holding them on into a sit is not a new attempt.
      this.keysArmed = false;
      return false;
    }
    if (!this.keysArmed) return false;
    this.keysArmed = false;
    return this.accept(nowMs);
  }

  /** New room, new `self`, leaving the world. */
  reset(): void {
    this.lastMs = Number.NEGATIVE_INFINITY;
    this.keysArmed = true;
  }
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
