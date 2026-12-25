/**
 * The buttons under the left thumb: sit or stand, walk or run (docs/modules/client-touch.md „Tlačítka pod palci“). They
 * stand in the row of the run pill (`.hud__meta`) and take its place.
 */
import { PLAYER_ACTIONS } from '../../host/tokens';
import { actionArt } from '../art-icon';
import { basicActionModel } from '../basic-actions';
import { el } from '../dom';
import { touchIcon } from './icons';
import type { TouchPart } from './part';
import { pressable, setAttr } from './press';
import './stance-row.css';

export const stanceRow: TouchPart = (ctx) => {
  const { t } = ctx;
  const actions = ctx.use(PLAYER_ACTIONS);
  const make = (id: 'sit' | 'run', run: () => void) => {
    const button = el('button', {
      className: `stance__button stance__button--${id}`,
      attrs: { type: 'button', 'data-testid': `touch-${id}` },
    });
    pressable(button, () => {
      if (button.getAttribute('aria-disabled') !== 'true') run();
    });
    return button;
  };
  const name = (button: HTMLButtonElement, text: string) => {
    setAttr(button, 'aria-label', text);
    if (button.title !== text) button.title = text;
  };

  const sit = make('sit', () => actions.toggleSit());
  sit.append(actionArt('sit', 'melee', 'stance__art'));
  const run = make('run', () => actions.toggleRun());
  const element = el(
    'div',
    {
      className: 'stance',
      attrs: { role: 'group', 'aria-label': t('ui.touch.stance'), 'data-testid': 'touch-stance' },
    },
    sit,
    run,
  );
  ctx.hud.mountStance(element);

  const giveUp = ctx.hud.combat.addView({
    render(state) {
      const model = basicActionModel(state, 'sit');
      name(sit, t(model.labelKey));
      setAttr(sit, 'aria-disabled', String(model.disabled));
      setAttr(sit, 'aria-pressed', String(model.active));
      setAttr(run, 'aria-disabled', String(state.dead));
    },
  });
  const giveUpRun = ctx.hud.watchRun((pill) => {
    run.hidden = pill === null;
    if (pill === null || run.dataset.state === pill) return;
    run.dataset.state = pill;
    run.replaceChildren(touchIcon(pill === 'walking' ? 'walk' : 'run', 'stance__icon'));
    name(run, t(`ui.run.${pill}`));
    setAttr(run, 'aria-pressed', String(pill !== 'walking'));
  });

  return {
    dispose() {
      giveUp();
      giveUpRun();
      element.remove();
    },
  };
};
