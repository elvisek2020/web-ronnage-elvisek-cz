/**
 * R3 (docs/modules/client-touch.md „Tlačítka pod palci“): the first button of the own answer under the right thumb, left of „Stát“ and „Vzít“. A
 * second way to the same place of the bar, for the one that is in a hurry (Opora has 1.8 to 3.4 s) and lies far from both thumbs. It shows
 * what the place shows (`skillSlot`) and is there only with an answer.
 */
import { ANSWERS } from '../../features/answers/public';
import { SKILLS } from '../../features/skills/public';
import {
  skillSlot,
  slotTooltipText,
  writeAnswer,
  type ActionBarState,
  type ActionSlotModel,
} from '../action-bar';
import { skillArt } from '../art-icon';
import { el } from '../dom';
import type { TouchPart } from './part';
import { pressable, setAttr } from './press';
import './answer-button.css';

interface Shown {
  readonly place: string;
  readonly element: HTMLElement;
  readonly giveUp: () => void;
}

export const answerButton: TouchPart = (ctx) => {
  const { t } = ctx;
  const answers = ctx.use(ANSWERS);
  const skills = ctx.use(SKILLS);
  let shown: Shown | null = null;

  const make = (place: string): Shown => {
    const face = el('span', { className: 'round__face' });
    const word = el('span', { className: 'round__word' });
    const sweep = el('span', { className: 'round__sweep', attrs: { 'aria-hidden': 'true' } });
    const seconds = el('span', { className: 'round__seconds', attrs: { 'aria-hidden': 'true' } });
    const button = el(
      'button',
      {
        className: 'round round--answer',
        attrs: { type: 'button', 'data-testid': 'touch-answer', 'data-hud-solid': '' },
      },
      face,
      sweep,
      seconds,
      word,
    );
    // Also one that cannot be used now: the words say why, as the server would.
    pressable(button, () => skills.use(place));
    // A group of its own over the others: it is there and gone as a whole, and hides with them.
    const element = el('div', { className: 'touch-grid touch-grid--answer' }, button);
    let mark: HTMLElement | null = null;
    let drawn = '';
    const write = (model: ActionSlotModel, state: Readonly<ActionBarState>) => {
      const form = model.formId ?? place;
      if (drawn !== form && model.skillIcon) {
        drawn = form;
        face.replaceChildren(skillArt(form, model.skillIcon, 'round__art', place));
        word.textContent = t(model.labelKey);
      }
      mark = writeAnswer(button, mark, model);
      const title = slotTooltipText(
        { ...model, keyHint: null, tooltip: model.tooltip.filter(({ key }) => key !== CLEAR_HINT) },
        state.catalog,
        t,
        null,
        false,
      );
      if (button.title !== title) button.title = title;
      setAttr(button, 'aria-disabled', String(model.disabled));
      button.classList.toggle('is-on', model.active || model.approaching === true);
      button.classList.toggle('is-called', model.calls === true);
      button.classList.toggle('is-flash', model.flash === true);
      button.classList.toggle('is-dry', model.noMana);
      sweep.hidden = model.sweep === null;
      if (model.sweep) sweep.style.setProperty('--sweep', model.sweep.fraction.toFixed(3));
      const left = model.sweep?.seconds ?? null;
      seconds.hidden = left === null;
      const text = left === null ? '' : String(left);
      if (seconds.textContent !== text) seconds.textContent = text;
    };
    ctx.hud.element.append(element);
    const noView = ctx.hud.combat.addView({
      render(state) {
        element.classList.toggle('is-dead', state.dead);
        write(skillSlot(state, 1, place), state);
      },
    });
    return {
      place,
      element,
      giveUp() {
        noView();
        element.remove();
      },
    };
  };

  const follow = () => {
    const place = answers.changed()[0]?.place ?? null;
    if (place === (shown?.place ?? null)) return;
    shown?.giveUp();
    shown = place === null ? null : make(place);
  };
  const stop = answers.onChange(follow);
  follow();
  return {
    dispose() {
      stop();
      shown?.giveUp();
      shown = null;
    },
  };
};

const CLEAR_HINT = 'ui.skills.slot_clear_hint';
