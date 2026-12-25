/** A finger rests on something in the world (`WorldInputTarget.held`): the menu of a player, the name of anything else. */
import type { Translate } from '../../i18n/translator';
import type { ClickedEntity } from '../../input/click-intent';
import type { PlayerActions } from '../../input/player-actions';
import type { WorldView } from '../../render';
import { showBubble } from './bubble';

export interface HeldContext {
  readonly t: Translate;
  readonly view: WorldView;
  /** Null outside the world. */
  readonly actions: PlayerActions | null;
}

/** A finger was lifted, or a second one came: the end of the words. */
const FINGERS = ['pointerup', 'pointercancel', 'pointerdown'] as const;

export function showHeld(
  { id, kind }: ClickedEntity,
  at: { readonly x: number; readonly y: number },
  { view, actions }: HeldContext,
): void {
  if (kind === 'player') {
    const player = view.playerSnapshot(id);
    if (player) actions?.playerMenu(player.name);
    return;
  }
  const name = view.nameOf(id);
  if (!name) return;
  const hide = showBubble(name, at);
  const over = () => {
    hide();
    for (const type of FINGERS) window.removeEventListener(type, over, true);
  };
  for (const type of FINGERS) window.addEventListener(type, over, true);
}
