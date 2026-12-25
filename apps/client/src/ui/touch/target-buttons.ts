/**
 * The buttons beside the target frame: × lets the target go, „⋯“ opens the menu of a player (whisper, block, report), as
 * a click on the name in the chat does (docs/modules/client-touch.md „Tlačítka pod palci“).
 */
import type { Translate } from '../../i18n/translator';
import type { PlayerActions } from '../../input/player-actions';
import { el } from '../dom';
import { touchIcon, type TouchIconName } from './icons';
import { pressable, setAttr } from './press';
import './target-buttons.css';

export interface TargetButtons {
  /** The target of the frame (`TargetInfo`). */
  show(target: { name: string; kind: 'mob' | 'player'; bot?: boolean }): void;
}

export function createTargetButtons(
  t: Translate,
  actions: Pick<PlayerActions, 'clearTarget' | 'playerMenu'>,
  frame: HTMLElement,
): TargetButtons {
  let name = '';
  const make = (id: string, icon: TouchIconName, run: () => void) => {
    const button = el(
      'button',
      {
        className: `target-button target-button--${id}`,
        attrs: { type: 'button', 'data-testid': `target-${id}`, 'data-hud-solid': '' },
      },
      touchIcon(icon),
    );
    pressable(button, run);
    frame.append(button);
    return button;
  };
  const clear = make('clear', 'close', () => actions.clearTarget());
  setAttr(clear, 'aria-label', t('ui.touch.clear_target'));
  clear.title = t('ui.touch.clear_target');
  const menu = make('menu', 'more', () => actions.playerMenu(name));
  return {
    show(target) {
      // Bots neither talk nor listen.
      menu.hidden = target.kind !== 'player' || target.bot === true;
      if (target.name === name) return;
      name = target.name;
      const label = t('ui.touch.player_menu', { name });
      setAttr(menu, 'aria-label', label);
      menu.title = label;
    },
  };
}
