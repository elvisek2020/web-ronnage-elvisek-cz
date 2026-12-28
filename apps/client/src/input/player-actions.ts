/**
 * What a player can order with a button instead of a key (docs/modules/client-touch.md): the same methods of the app the
 * keys call, so the messages, the limits and `INTENT_RULES` are the same. The state behind the buttons is not here: a view
 * gets it from `CombatHud.addView`.
 */
import type { Ground } from '../host/parts';

export interface PlayerActions {
  /** The current target; without one nothing. */
  readonly attack: () => void;
  /** `Tab`: whoever attacks me first. Selects only. */
  readonly nextTarget: () => void;
  readonly clearTarget: () => void;
  /** Somebody in sight, like a click on him (D1: the frame of a friend). */
  readonly select: (id: number) => void;
  /** Stands still: a walk, a long route and the auto-attack end. */
  readonly stop: () => void;
  /** `F`: an own drop, a thing, a person. */
  readonly takeOrTalk: () => void;
  readonly toggleSit: () => void;
  readonly toggleRun: () => void;
  /** The menu of a player in the chat: whisper, block, report. */
  readonly playerMenu: (name: string) => void;
  /** Where the character walks to, null = nowhere (`RouteTarget`). */
  readonly destination: () => Ground | null;
}

/** The methods of `App` behind them. */
export interface ActionSource {
  attack(): void;
  tabTarget(): void;
  selectTarget(id: number): void;
  clearTarget(): void;
  stopMoving(): void;
  pickupOrTalk(): void;
  toggleSit(): void;
  toggleRun(): void;
}

export const createPlayerActions = (
  app: ActionSource,
  world: Pick<PlayerActions, 'playerMenu' | 'destination'>,
): PlayerActions => ({
  attack: () => app.attack(),
  nextTarget: () => app.tabTarget(),
  clearTarget: () => app.clearTarget(),
  select: (id) => app.selectTarget(id),
  stop: () => app.stopMoving(),
  takeOrTalk: () => app.pickupOrTalk(),
  toggleSit: () => app.toggleSit(),
  toggleRun: () => app.toggleRun(),
  playerMenu: world.playerMenu,
  destination: world.destination,
});
