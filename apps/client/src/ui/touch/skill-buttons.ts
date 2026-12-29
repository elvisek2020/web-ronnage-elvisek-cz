/**
 * Three skills under the right thumb (docs/modules/client-touch.md „Tři dovednosti pod palcem“): a second way to their places of
 * the bar, which lies far from both thumbs. They show what the place shows (`skillSlot`) and do what its key does. What lies on
 * them says `skills/thumb-places.ts`: the class, the own answer (R3), or the player, who holds one and slides on to another.
 */
import type { SkillCatalogEntry } from '@ronnage/content-schema';
import { ANSWERS } from '../../features/answers/public';
import { SKILLS } from '../../features/skills/public';
import { DEVICE_STORAGE } from '../../host/tokens';
import { buttonOf, classSkillIds } from '../../skills/catalog';
import { resultLines } from '../../skills/skill-results';
import { skillStatsLines } from '../../skills/skill-text';
import {
  THUMB_PLACES,
  thumbRow,
  withAnswer,
  withSkill,
  type ThumbRow,
  type ThumbWish,
} from '../../skills/thumb-places';
import { ThumbStore, thumbKey } from '../../skills/thumb-store';
import {
  skillKnown,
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
import { createSkillCard, type CardSkill } from './skill-card';
import { bindSlideHold } from './slide-hold';
import './skill-buttons.css';

/** A skill that came to a place with a new level lights up so long (ms), or until it is used. */
const FRESH_MS = 12_000;
/** How often it is asked whether the third place fits (ms). */
const LOOK_MS = 500;
/** Lines of a slot that speak of the bar, not of the skill. */
const OF_THE_BAR: readonly string[] = ['ui.skills.slot_clear_hint', 'ui.branch.instead_of'];

interface RoundSkill {
  readonly button: HTMLButtonElement;
  write(model: ActionSlotModel, isFresh: boolean): void;
  hide(): void;
}

export const skillButtons: TouchPart = (ctx) => {
  const { t } = ctx;
  const { classId, id: characterId } = ctx.character;
  const answers = ctx.use(ANSWERS);
  const skills = ctx.use(SKILLS);
  const { catalog } = skills;
  const store = new ThumbStore(ctx.use(DEVICE_STORAGE), thumbKey(characterId));
  const book = classSkillIds(catalog, classId);
  const wanted =
    catalog?.thumb?.[classId] ?? book.slice(0, THUMB_PLACES).map((skillId) => [skillId]);
  const formOf = (place: string) => answers.formOf(place);

  /** The place of the bar behind the first button of the answer that counts. */
  let answer: string | null = null;
  let state: Readonly<ActionBarState> | null = null;
  /** What lies there now, null = nothing was drawn yet. */
  let shown: ThumbRow | null = null;
  let fresh: ReadonlySet<string> = new Set();
  let dark: ReturnType<typeof setTimeout> | null = null;

  const isKnown = (id: string) => {
    const entry = buttonOf(catalog, id, formOf);
    return state !== null && entry !== undefined && skillKnown(state, id, entry.levelRequired);
  };
  /** The places that fit on this page (`--grid-third` in action-grid.css). */
  let room = THUMB_PLACES;
  const wish = (): ThumbWish => ({ wanted, isKnown, answer, chosen: store.of(answer), room });
  const light = (ids: readonly string[]) => {
    if (dark !== null) clearTimeout(dark);
    dark = ids.length > 0 ? setTimeout(() => light([]), FRESH_MS) : null;
    if (ids.length === 0 && fresh.size === 0) return;
    fresh = new Set(ids);
    draw();
  };

  // --- what a held button says ------------------------------------------------------------------------------
  const cardSkill = (id: string, entry: SkillCatalogEntry, now: ActionBarState): CardSkill => {
    const model = { ...skillSlot(now, 1, id), keyHint: null };
    const about = model.tooltip.filter(({ key }) => !OF_THE_BAR.includes(key));
    const own = now.own ?? null;
    return {
      id,
      name: t(entry.nameKey),
      art: () => skillArt(entry.id, entry.icon, 'skill-card__icon', id),
      tooltip: slotTooltipText({ ...model, tooltip: [] }, catalog, t, null, false, own),
      results: resultLines(entry, own, catalog, t),
      text: t(entry.descKey),
      numbers: skillStatsLines(entry, t).join(' · '),
      state: about.map(({ key, params }) => t(key, params)).join(' '),
    };
  };
  let held = 0;
  const card = createSkillCard(
    ctx.hud.element,
    { label: t('ui.touch.thumb_card'), choose: t('ui.touch.thumb_choose') },
    (id) => {
      if (!shown) return;
      store.put(answer, withSkill(wish(), held, id));
      draw();
    },
  );
  const open = (place: number) => {
    const id = shown?.[place];
    if (!id || !state) return;
    held = place;
    const now = state;
    const of = (one: string) => {
      const entry = buttonOf(catalog, one, formOf);
      return entry && isKnown(one) ? [cardSkill(one, entry, now)] : [];
    };
    const [own] = of(id);
    if (own) card.open(rounds[place]!.button, own, book.filter((one) => one !== id).flatMap(of));
  };

  // --- the buttons ------------------------------------------------------------------------------------------
  const make = (place: number): RoundSkill => {
    const face = el('span', { className: 'round__face' });
    const word = el('span', { className: 'round__word' });
    const sweep = el('span', { className: 'round__sweep', attrs: { 'aria-hidden': 'true' } });
    const seconds = el('span', { className: 'round__seconds', attrs: { 'aria-hidden': 'true' } });
    const button = el(
      'button',
      {
        className: `round round--skill round--p${place + 1} is-off`,
        attrs: {
          type: 'button',
          'data-testid': `touch-skill-${place + 1}`,
          'aria-haspopup': 'dialog',
        },
      },
      face,
      sweep,
      seconds,
      word,
    );
    const isHold = bindSlideHold(button, {
      open: () => open(place),
      slide: (x, y) => card.slide(x, y),
      lift: (x, y) => card.lift(x, y),
      undo: () => card.close(),
    });
    // Also one that cannot be used now: the words say why, as the server would.
    pressable(button, () => {
      const id = shown?.[place];
      if (isHold() || !id) return;
      if (fresh.has(id)) light([...fresh].filter((one) => one !== id));
      skills.use(id);
    });
    let mark: HTMLElement | null = null;
    let drawn = '';
    return {
      button,
      hide() {
        button.classList.add('is-off');
        setAttr(button, 'data-hud-solid', null);
        setAttr(button, 'data-skill', null);
      },
      write(model, isFresh) {
        const id = model.skillId ?? '';
        const form = model.formId ?? id;
        if (drawn !== form && model.skillIcon) {
          drawn = form;
          face.replaceChildren(skillArt(form, model.skillIcon, 'round__art', id));
          word.textContent = t(model.labelKey);
        }
        button.classList.remove('is-off');
        setAttr(button, 'data-hud-solid', '');
        setAttr(button, 'data-skill', id);
        mark = writeAnswer(button, mark, model);
        setAttr(button, 'aria-disabled', String(model.disabled));
        button.classList.toggle('is-on', model.active || model.approaching === true);
        button.classList.toggle('is-called', model.calls === true);
        button.classList.toggle('is-waiting', model.waits === true);
        button.classList.toggle('is-flash', model.flash === true);
        button.classList.toggle('is-fresh', isFresh || model.fresh === true);
        button.classList.toggle('is-dry', model.noMana);
        sweep.hidden = model.sweep === null;
        if (model.sweep) sweep.style.setProperty('--sweep', model.sweep.fraction.toFixed(3));
        const left = model.sweep?.seconds ?? null;
        seconds.hidden = left === null;
        const text = left === null ? '' : String(left);
        if (seconds.textContent !== text) seconds.textContent = text;
      },
    };
  };
  const rounds = Array.from({ length: THUMB_PLACES }, (_, place) => make(place));
  // A group of its own over the others: it hides as a whole under a window that needs its place.
  const element = el(
    'div',
    {
      className: 'touch-grid touch-grid--skills',
      attrs: { role: 'group', 'aria-label': t('ui.touch.skills'), 'data-testid': 'touch-skills' },
    },
    ...rounds.map(({ button }) => button),
  );
  ctx.hud.element.append(element);

  const draw = () => {
    if (!state) return;
    const now = thumbRow(wish());
    rounds.forEach((round, place) => {
      const id = now[place] ?? null;
      if (id === null) round.hide();
      else round.write(skillSlot(state!, 1, id), fresh.has(id));
    });
    shown = now;
  };

  const giveUp = ctx.hud.combat.addView({
    render(next) {
      const before = shown;
      state = next;
      element.classList.toggle('is-dead', next.dead);
      if (next.dead) card.close();
      draw();
      // A new level brought something: the answer and the choice are those of a moment ago.
      const came = before ? (shown ?? []).filter((id) => id !== null && !before.includes(id)) : [];
      if (came.length > 0) light(came as string[]);
    },
  });
  const follow = (isNews: boolean) => {
    const next = answers.changed()[0]?.place ?? null;
    if (next === answer) return;
    // Who answers while the button lies there already finds it where it was: nothing moves under the thumb.
    if (isNews && next !== null && store.of(next) === null && shown?.includes(next))
      store.put(next, withAnswer(wish(), next));
    answer = next;
    card.close();
    draw();
  };
  const stop = answers.onChange(({ isNews }) => follow(isNews));
  follow(false);

  let looked = Number.NEGATIVE_INFINITY;
  return {
    frame(nowMs) {
      // The size of the page and what stands under the minimap decide it in the sheet; a place without room lies outside.
      if (nowMs - looked < LOOK_MS) return;
      looked = nowMs;
      const next =
        rounds[THUMB_PLACES - 1]!.button.offsetLeft < 0 ? THUMB_PLACES - 1 : THUMB_PLACES;
      if (next === room) return;
      room = next;
      draw();
    },
    roomChanged: () => card.close(),
    dispose() {
      stop();
      giveUp();
      card.close();
      if (dark !== null) clearTimeout(dark);
      element.remove();
    },
  };
};
