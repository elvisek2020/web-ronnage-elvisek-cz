/**
 * What a phone has around the three skills under the right thumb (docs/modules/client-phone.md): one more skill, the two draughts, and
 * „Celá lišta“, which opens the whole bar. The circles do what their place of the bar does; a finger that rests on one opens the same card as
 * on the three inner ones, and what is chosen there is kept in the device.
 */
import type { SkillCatalogEntry } from '@ronnage/content-schema';
import { ANSWERS } from '../../../features/answers/public';
import { SKILLS } from '../../../features/skills/public';
import { DEVICE_STORAGE } from '../../../host/tokens';
import { isPhoneMode } from '../../../input/phone-mode';
import { buttonOf, classSkillIds } from '../../../skills/catalog';
import {
  actionBarModel,
  skillKnown,
  skillSlot,
  writeAnswer,
  type ActionBarState,
  type ActionSlotModel,
} from '../../action-bar';
import { itemArt, skillArt } from '../../art-icon';
import { el } from '../../dom';
import { cardDraught, cardSkill } from '../card-skill';
import type { TouchPart } from '../part';
import { pressable, setAttr } from '../press';
import { createSkillCard, type CardSkill } from '../skill-card';
import { bindSlideHold } from '../slide-hold';
import { phoneIcon } from './icons';
import {
  DRAUGHTS,
  canLie,
  isDraught,
  outerKey,
  outerRow,
  outerText,
  parseOuter,
  withOuter,
  type OuterRow,
  type OuterWish,
} from './outer-places';

/** The screen while „Celá lišta“ is open. */
export const BAR_OPEN = 'phone-bar-open';
/** How often it is asked whether the inner circles have changed (ms). */
const LOOK_MS = 250;

const PLACES = ['skill', 'healing', 'mana'] as const;

export const outerArc: TouchPart = (ctx) => {
  if (!isPhoneMode()) return {};
  const { t } = ctx;
  const answers = ctx.use(ANSWERS);
  const skills = ctx.use(SKILLS);
  const { catalog } = skills;
  const storage = ctx.use(DEVICE_STORAGE);
  const screen = ctx.hud.element;
  const { classId, id: characterId } = ctx.character;
  const book = classSkillIds(catalog, classId);
  const entryOf = (id: string): SkillCatalogEntry | undefined =>
    buttonOf(catalog, id, (place) => answers.formOf(place));

  let state: Readonly<ActionBarState> | null = null;
  let models: readonly ActionSlotModel[] = [];
  let chosen: OuterRow = parseOuter(storage?.getItem(outerKey(characterId)) ?? null);
  let shown: OuterRow = [];
  /** Who lies under the thumb is said by the three buttons themselves. */
  const underThumb = () =>
    [...screen.querySelectorAll<HTMLElement>('.touch-grid--skills [data-skill]')].map(
      ({ dataset }) => dataset.skill ?? '',
    );
  let under: readonly string[] = [];
  const isKnown = (id: string) => {
    const entry = entryOf(id);
    return state !== null && entry !== undefined && skillKnown(state, id, entry.levelRequired);
  };
  const wish = (): OuterWish => ({ models, under, catalog, isKnown, chosen });
  const modelOf = (id: string): ActionSlotModel | null =>
    isDraught(id)
      ? (models.find(({ draught }) => draught === id) ?? null)
      : state && skillSlot(state, 1, id);
  const cardOf = (id: string): readonly CardSkill[] => {
    const model = modelOf(id);
    if (!state || !model || !canLie(wish(), id)) return [];
    if (isDraught(id)) return [cardDraught(id, model, t)].flatMap((one) => one ?? []);
    const entry = entryOf(id);
    return entry ? [cardSkill(id, entry, state, t)] : [];
  };

  let held = 0;
  const card = createSkillCard(
    screen,
    { label: t('ui.phone.outer_card'), choose: t('ui.touch.thumb_choose') },
    (id) => {
      chosen = withOuter(wish(), held, id);
      storage?.setItem(outerKey(characterId), outerText(chosen));
      draw();
    },
  );
  const open = (place: number) => {
    const id = shown[place];
    const [own] = id ? cardOf(id) : [];
    if (!own) return;
    held = place;
    const others = [...book, ...DRAUGHTS].filter((one) => one !== id);
    card.open(rounds[place]!.button, own, others.flatMap(cardOf));
  };

  const make = (name: (typeof PLACES)[number], place: number) => {
    const face = el('span', { className: 'round__face' });
    const sweep = el('span', { className: 'round__sweep', attrs: { 'aria-hidden': 'true' } });
    const seconds = el('span', { className: 'round__seconds', attrs: { 'aria-hidden': 'true' } });
    const count = el('span', { className: 'round__count', attrs: { 'aria-hidden': 'true' } });
    const button = el(
      'button',
      {
        className: `round round--skill round--outer round--${name} is-off`,
        attrs: { type: 'button', 'data-testid': `phone-${name}`, 'aria-haspopup': 'dialog' },
      },
      face,
      sweep,
      seconds,
      count,
    );
    const isHold = bindSlideHold(button, {
      open: () => open(place),
      slide: (x, y) => card.slide(x, y),
      lift: (x, y) => card.lift(x, y),
      undo: () => card.close(),
    });
    pressable(button, () => {
      const id = shown[place];
      if (isHold() || !id) return;
      if (!isDraught(id)) return skills.use(id);
      const slot = models.findIndex(({ draught }) => draught === id);
      if (slot >= 0) skills.bar.use(slot);
    });
    let drawn = '';
    let mark: HTMLElement | null = null;
    return {
      button,
      write(model: ActionSlotModel | null) {
        button.classList.toggle('is-off', model === null);
        setAttr(button, 'data-hud-solid', model ? '' : null);
        if (!model) return;
        const picture = model.item?.itemId ?? model.formId ?? model.skillId ?? '';
        if (picture !== drawn) {
          drawn = picture;
          const art = model.item
            ? itemArt(model.item.itemId, model.item.icon, 'round__art')
            : model.skillIcon &&
              skillArt(picture, model.skillIcon, 'round__art', model.skillId ?? picture);
          face.replaceChildren(...(art ? [art] : []));
        }
        setAttr(button, 'aria-label', t(model.labelKey));
        setAttr(button, 'aria-disabled', String(model.disabled));
        mark = writeAnswer(button, mark, model);
        button.classList.toggle('is-on', model.active || model.approaching === true);
        button.classList.toggle('is-called', model.calls === true);
        button.classList.toggle('is-waiting', model.waits === true);
        button.classList.toggle('is-dry', model.noMana || model.item?.count === 0);
        sweep.hidden = model.sweep === null;
        if (model.sweep) sweep.style.setProperty('--sweep', model.sweep.fraction.toFixed(3));
        const left = model.sweep?.seconds ?? null;
        seconds.hidden = left === null;
        const text = left === null ? '' : String(left);
        if (seconds.textContent !== text) seconds.textContent = text;
        count.hidden = !model.item;
        const has = model.item ? String(model.item.count) : '';
        if (count.textContent !== has) count.textContent = has;
      },
    };
  };
  const rounds = PLACES.map(make);

  const more = el(
    'button',
    {
      className: 'round phone-more',
      attrs: {
        type: 'button',
        'data-testid': 'phone-more',
        'data-hud-solid': '',
        'aria-label': t('ui.phone.more'),
        title: t('ui.phone.more'),
        'aria-expanded': 'false',
      },
    },
    phoneIcon('grid'),
  );
  pressable(more, () => {
    const isOpen = screen.classList.toggle(BAR_OPEN);
    more.setAttribute('aria-expanded', String(isOpen));
  });

  const element = el(
    'div',
    {
      className: 'touch-grid touch-grid--outer',
      attrs: { role: 'group', 'aria-label': t('ui.phone.outer'), 'data-testid': 'phone-outer' },
    },
    ...rounds.map(({ button }) => button),
    more,
  );
  screen.append(element);

  const draw = () => {
    if (!state) return;
    under = underThumb();
    shown = outerRow(wish());
    rounds.forEach((round, n) => {
      const id = shown[n] ?? null;
      round.write(id === null ? null : modelOf(id));
    });
  };
  const giveUp = ctx.hud.combat.addView({
    render(next) {
      state = next;
      models = actionBarModel(next);
      element.classList.toggle('is-dead', next.dead);
      if (next.dead) card.close();
      draw();
    },
  });
  let looked = Number.NEGATIVE_INFINITY;
  return {
    frame(nowMs) {
      // A choice for an inner circle changes nothing of the bar, so nobody else says it.
      if (nowMs - looked < LOOK_MS) return;
      looked = nowMs;
      if (underThumb().join() !== under.join()) draw();
    },
    roomChanged: () => card.close(),
    dispose() {
      giveUp();
      card.close();
      element.remove();
      screen.classList.remove(BAR_OPEN);
    },
  };
};
