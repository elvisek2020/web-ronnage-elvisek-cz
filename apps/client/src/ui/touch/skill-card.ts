/**
 * What a held skill button says (docs/modules/client-touch.md „Tři dovednosti pod palcem“): the skill, what it does in the own
 * hands, and the other known skills. The finger slides on to one of them and lets go, or lets go and taps one. The next press
 * anywhere else closes it; on the world it does nothing more, on a button it does what the button does.
 */
import { el } from '../dom';
import { setAttr } from './press';
import './skill-card.css';

export interface CardSkill {
  readonly id: string;
  readonly name: string;
  readonly art: () => HTMLElement;
  /** Everything about it, for a finger that rests on its picture. */
  readonly tooltip: string;
  /** What it does in the own hands. */
  readonly results: readonly string[];
  readonly text: string;
  /** Mana, cooldown, cast, range. */
  readonly numbers: string;
  /** Why it cannot be used now. */
  readonly state: string;
}

export interface CardWords {
  readonly label: string;
  readonly choose: string;
}

export interface SkillCard {
  readonly isOpen: boolean;
  /** Beside `button`; `own` = what lies there, `others` = what could. */
  open(button: HTMLElement, own: CardSkill, others: readonly CardSkill[]): void;
  /** The finger that opened it is there (px of the page). */
  slide(x: number, y: number): void;
  /** It was lifted there: on another skill that one is chosen, else the card stays. */
  lift(x: number, y: number): void;
  close(): void;
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
interface Size {
  readonly width: number;
  readonly height: number;
}

/** Between the button and the card, and between the card and the edge of the page (px). */
const GAP_PX = 14;
const EDGE_PX = 8;

const within = (value: number, room: number) => Math.max(EDGE_PX, Math.min(value, room - EDGE_PX));

/** Upper left corner: over the button, where no hand lies; without room there left of it. */
export function cardPlace(button: Box, card: Size, page: Size): { x: number; y: number } {
  const right = page.width - card.width;
  const bottom = page.height - card.height;
  const over = button.top - GAP_PX - card.height;
  if (over >= EDGE_PX) return { x: within(button.right + EDGE_PX - card.width, right), y: over };
  return {
    x: within(button.left - GAP_PX - card.width, right),
    y: within((button.top + button.bottom - card.height) / 2, bottom),
  };
}

export function createSkillCard(
  hud: HTMLElement,
  words: CardWords,
  choose: (skillId: string) => void,
): SkillCard {
  let close = (): void => undefined;
  /** The finger is over this one. */
  let over: string | null = null;
  let chips: { readonly skill: CardSkill; readonly element: HTMLElement }[] = [];
  let show = (_: CardSkill | null): void => undefined;
  let isOpen = false;

  const at = (x: number, y: number) =>
    chips.find(({ element }) => {
      const box = element.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    }) ?? null;
  const point = (chip: (typeof chips)[number] | null) => {
    if (over === (chip?.skill.id ?? null)) return;
    over = chip?.skill.id ?? null;
    for (const { element, skill } of chips) element.classList.toggle('is-over', skill.id === over);
    show(chip?.skill ?? null);
  };

  return {
    get isOpen() {
      return isOpen;
    },
    open(button, own, others) {
      close();
      const about = el('div', { className: 'skill-card__about', attrs: { 'aria-live': 'polite' } });
      show = (skill) => {
        const { art, name, results, text, numbers, state } = skill ?? own;
        about.replaceChildren(
          el('span', { className: 'skill-card__picture', attrs: { 'aria-hidden': 'true' } }, art()),
          el(
            'div',
            { className: 'skill-card__words' },
            el('strong', { className: 'skill-card__name', text: name }),
            ...results.map((line) => el('span', { className: 'skill-card__result', text: line })),
            skill === null && state !== ''
              ? el('span', { className: 'skill-card__state', text: state })
              : null,
          ),
          el('p', { className: 'skill-card__text', text }),
          el('p', { className: 'skill-card__numbers', text: numbers }),
        );
      };
      show(null);
      over = null;
      chips = others.map((skill) => {
        const element = el(
          'button',
          {
            className: 'skill-card__chip',
            attrs: { type: 'button', 'data-skill': skill.id, title: skill.tooltip },
          },
          el(
            'span',
            { className: 'skill-card__art', attrs: { 'aria-hidden': 'true' } },
            skill.art(),
          ),
          el('span', { className: 'skill-card__chip-name', text: skill.name }),
        );
        element.addEventListener('click', () => {
          close();
          choose(skill.id);
        });
        return { skill, element };
      });
      const card = el(
        'div',
        {
          className: 'skill-card',
          attrs: {
            role: 'dialog',
            'aria-label': words.label,
            'data-testid': 'skill-card',
            'data-hud-solid': '',
          },
        },
        about,
        chips.length > 0 ? el('p', { className: 'skill-card__choose', text: words.choose }) : null,
        el('div', { className: 'skill-card__chips' }, ...chips.map(({ element }) => element)),
      );
      // Under everything of the HUD: a tap on the world only closes the card, nobody walks there.
      const behind = el('div', {
        className: 'skill-card-behind',
        attrs: { 'aria-hidden': 'true' },
      });
      hud.prepend(behind);
      hud.append(card);
      // The HUD is zoomed (`--ui-scale`): from px of the page to its own.
      const page = hud.getBoundingClientRect();
      const scale = hud.offsetWidth > 0 ? page.width / hud.offsetWidth : 1;
      const box = button.getBoundingClientRect();
      const { x, y } = cardPlace(
        {
          left: (box.left - page.left) / scale,
          top: (box.top - page.top) / scale,
          right: (box.right - page.left) / scale,
          bottom: (box.bottom - page.top) / scale,
        },
        { width: card.offsetWidth, height: card.offsetHeight },
        { width: hud.offsetWidth, height: hud.offsetHeight },
      );
      card.style.setProperty('left', `${Math.round(x)}px`);
      card.style.setProperty('top', `${Math.round(y)}px`);
      setAttr(button, 'aria-expanded', 'true');
      button.classList.add('is-held');

      const elsewhere = (event: Event) => {
        if (!(event.target instanceof Node && card.contains(event.target))) close();
      };
      window.addEventListener('pointerdown', elsewhere, true);
      window.addEventListener('keydown', elsewhere, true);
      isOpen = true;
      close = () => {
        window.removeEventListener('pointerdown', elsewhere, true);
        window.removeEventListener('keydown', elsewhere, true);
        card.remove();
        behind.remove();
        setAttr(button, 'aria-expanded', null);
        button.classList.remove('is-held');
        chips = [];
        over = null;
        isOpen = false;
        close = () => undefined;
      };
    },
    slide: (x, y) => point(at(x, y)),
    lift(x, y) {
      const chip = at(x, y);
      point(null);
      if (!chip) return;
      close();
      choose(chip.skill.id);
    },
    close: () => close(),
  };
}
