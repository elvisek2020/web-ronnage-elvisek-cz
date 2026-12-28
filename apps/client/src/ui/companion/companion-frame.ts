/**
 * D2 (docs/modules/client-companions.md): the frame of the companion under the tracked quests (`companion-place.ts`), of the size of a friend's: his sign, his name, and in one line what he
 * does. A tap whistles while he is not here; „⋯“, a finger that rests and the right button open what can be asked of him (`companion-menu.ts`). What he says while
 * nobody can see him stands beside the frame. Thin DOM: only a change is written.
 */
import type { CompanionMood } from '@ronnage/protocol';
import type { Translate } from '../../i18n/translator';
import { icon } from '../icons';
import { npcPortraitUrl } from '../../npc/portraits';
import { h, setKids, setText } from '../ledger';
import { roleIcon } from '../nav/role-icons';
import { bindOwnHold } from '../party/own-hold';
import { touchIcon } from '../touch/icons';
import { pressable, setAttr } from '../touch/press';
import './companion.css';

export interface CompanionFrameView {
  readonly mood: CompanionMood;
  /** `ui.companion.*` of the line under his name. */
  readonly wordsKey: string;
  /** He may throw one. */
  readonly pebble: boolean;
}

export interface CompanionFrameOptions {
  readonly t: Translate;
  readonly name: string;
  /** The person of `content/npcs` he is: his painted face, or the sign of a traveller. */
  readonly npc: string;
  readonly whistle: () => void;
  readonly menu: (viaPointer: boolean) => void;
}

export interface CompanionFrame {
  readonly element: HTMLElement;
  render(view: CompanionFrameView): void;
  /** Words beside the frame, null = none. */
  say(text: string | null, loud?: boolean): void;
  /** The menu is open: its button says so. */
  setMenu(open: boolean): void;
  /** It lights up for a while: nobody has seen it before. */
  setNew(on: boolean): void;
  /** Something lies over its place: it stands there unseen. */
  setCovered(on: boolean): void;
}

/** A tap calls him: he is somewhere else and would come. */
export const whistles = (mood: CompanionMood): boolean => mood === 'home' || mood === 'waits';

function face(npcId: string): HTMLElement {
  const url = npcPortraitUrl(npcId);
  const element = h('span', 'companion-frame__face', {}, roleIcon('traveller', 'icon'));
  if (url === null) return element;
  const image = h('img', '', { alt: '', draggable: 'false' });
  // The sign stays until the picture is here, and when it never comes.
  image.addEventListener('load', () => element.replaceChildren(image));
  image.src = url;
  return element;
}

export function createCompanionFrame(options: CompanionFrameOptions): CompanionFrame {
  const { name, t } = options;
  const pebble = h('span', 'companion-frame__pebble');
  const words = h('span', 'companion-frame__words');
  const call = h('span', 'companion-frame__call', {}, icon('whistle'));
  const body = h(
    'button',
    'companion-frame__body',
    { type: 'button', 'data-testid': 'companion-frame' },
    h('span', 'companion-frame__sign', {}, face(options.npc), pebble),
    h('b', 'companion-frame__name', {}, name),
    words,
    call,
  );
  let mood: CompanionMood = 'home';
  pressable(body, () => {
    if (whistles(mood)) options.whistle();
    else options.menu(true);
  });
  bindOwnHold(body, () => options.menu(true));
  const menu = h('button', 'companion-frame__menu', {
    type: 'button',
    'aria-haspopup': 'menu',
    'aria-expanded': false,
    'aria-label': t('ui.companion.menu', { name }),
    'data-testid': 'companion-menu-button',
  });
  menu.append(touchIcon('more'));
  menu.addEventListener('mousedown', (event) => event.preventDefault());
  menu.addEventListener('click', (event) => {
    options.menu(event.detail > 0);
    if (event.detail > 0) menu.blur();
  });
  const said = h('p', 'companion-said', { role: 'status', 'data-hud-solid': '' });
  said.hidden = true;
  const frame = h('div', 'friend-frame', { 'data-hud-solid': '' }, body, menu);
  const element = h('div', 'companion-frame', {}, frame, said);
  let shown = '';
  return {
    element,
    render(view) {
      const key = JSON.stringify(view);
      if (key === shown) return;
      shown = key;
      mood = view.mood;
      const line = t(view.wordsKey);
      setText(words, line);
      setAttr(element, 'data-mood', view.mood);
      element.classList.toggle('has-pebble', view.pebble);
      call.hidden = !whistles(view.mood);
      const says = t('ui.companion.frame', { name, mood: line });
      setAttr(body, 'aria-label', whistles(mood) ? `${says}. ${t('ui.companion.whistle')}` : says);
    },
    say(text, loud = false) {
      said.hidden = text === null;
      said.classList.toggle('is-loud', loud);
      setKids(said, text ?? '');
    },
    setMenu: (open) => setAttr(menu, 'aria-expanded', String(open)),
    setNew: (on) => void element.classList.toggle('is-new', on),
    setCovered: (on) => void element.classList.toggle('is-covered', on),
  };
}
