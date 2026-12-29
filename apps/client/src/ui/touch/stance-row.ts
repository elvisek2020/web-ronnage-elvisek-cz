/**
 * The buttons under the left thumb: sit or stand, walk or run, and stop while there is something to stop
 * (docs/modules/client-touch.md „Tlačítka pod palci“). They stand in the row of the run pill (`.hud__meta`) and take its place.
 */
import type { Ground } from '../../host/parts';
import { PLAYER_ACTIONS } from '../../host/tokens';
import { actionArt } from '../art-icon';
import { basicActionModel } from '../basic-actions';
import { el } from '../dom';
import { touchIcon } from './icons';
import type { TouchPart } from './part';
import { pressable, setAttr } from './press';
import './stance-row.css';

/** A walk to a place farther than this (m) has a button that ends it. */
export const LONG_WALK_M = 20;
/** How often it is asked where the character walks (ms). */
const LOOK_MS = 100;

/**
 * Is there a long walk to end? Once shown for a place it stays until the character is there: a button that goes away
 * under the thumb would let the tap through to the ground.
 */
export class LongWalk {
  private to: Ground | null = null;
  private long = false;

  at(from: Ground | null, to: Ground | null): boolean {
    const same = to !== null && this.to !== null && to.x === this.to.x && to.z === this.to.z;
    this.to = to && { x: to.x, z: to.z };
    if (to === null || from === null) this.long = false;
    else this.long = (same && this.long) || Math.hypot(to.x - from.x, to.z - from.z) > LONG_WALK_M;
    return this.long;
  }
}

export const stanceRow: TouchPart = (ctx) => {
  const { me, t } = ctx;
  const actions = ctx.use(PLAYER_ACTIONS);
  const make = (id: 'sit' | 'run' | 'stop', run: () => void) => {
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
  // At the end of the row, so nothing moves when it comes and goes.
  const stop = make('stop', () => actions.stop());
  stop.append(touchIcon('halt', 'stance__icon'));
  name(stop, t('ui.touch.stop'));
  stop.classList.add('is-off');
  const walk = new LongWalk();
  let fighting = false;
  let far = false;
  const showStop = () => stop.classList.toggle('is-off', !fighting && !far);
  const element = el(
    'div',
    {
      className: 'stance',
      attrs: { role: 'group', 'aria-label': t('ui.touch.stance'), 'data-testid': 'touch-stance' },
    },
    sit,
    run,
    stop,
  );
  ctx.hud.mountStance(element);

  const giveUp = ctx.hud.combat.addView({
    render(state) {
      const model = basicActionModel(state, 'sit');
      name(sit, t(model.labelKey));
      setAttr(sit, 'aria-disabled', String(model.disabled));
      setAttr(sit, 'aria-pressed', String(model.active));
      setAttr(run, 'aria-disabled', String(state.dead));
      fighting = basicActionModel(state, 'attack').active;
      showStop();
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

  let looked = Number.NEGATIVE_INFINITY;
  return {
    frame(nowMs) {
      if (nowMs - looked < LOOK_MS) return;
      looked = nowMs;
      far = walk.at(me.dead ? null : me.pose(), actions.destination());
      showStop();
    },
    dispose() {
      giveUp();
      giveUpRun();
      element.remove();
    },
  };
};
