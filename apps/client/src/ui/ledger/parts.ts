/**
 * M6 (docs/milestones/M6-UI.md §4, docs/modules/client-ledger.md): the shared parts of the „Runová
 * kniha“ windows (dialogue, trade; quests of M6.1): iron frame, linen leaf, portrait arch, gold
 * button, tabs, slots, money. Drawing only; the rule of the family: iron holds the things, the one
 * leaf of a window holds the words, one gold button per window that says why it cannot be used.
 *
 * „Off“ is `aria-disabled="true"` and the node stays focusable.
 */
import type { ItemCatalogEntry } from '@ronnage/content-schema';
import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { Translate } from '../../i18n/translator';
import { isTouchMode } from '../../input/touch-mode';
import { ROLE_ICONS } from '../../npc/dialogue-model';
import { npcPortraitUrl } from '../../npc/portraits';
import { assetUrl, renderCatalog } from '../../render/assets/catalog';
import { itemArt, whenDecoded } from '../art-icon';
import { icon, type IconName } from '../icons';
import { h, setKids, setText, setVars, type Kid } from './build';
import { chevron, clasp, coin, corner, leaf } from './drawings';
import { num } from './text';
import './ledger.css';

export const lineIcon = (name: IconName): SVGSVGElement => icon(name, 'rl-icon');

/** Pictures of the frame (content/assets.yaml); a missing one leaves the plain gradients. */
const TEXTURES = {
  '--rl-iron-tex': 'asset.ui_iron_plate',
  '--rl-paper-tex': 'asset.ui_leaf_paper',
  '--rl-edge-tex': 'asset.ui_leaf_edge',
} as const;

export function frame(className: string, label: string): HTMLElement {
  const element = h(
    'section',
    `rl-frame ${className}`,
    { role: 'dialog', 'aria-label': label, tabindex: -1 },
    h('span', 'rl-frame__plate', { 'aria-hidden': true }),
    corner('tl'),
    corner('tr'),
    corner('bl'),
    corner('br'),
  );
  const catalog = renderCatalog();
  for (const [name, assetId] of Object.entries(TEXTURES)) {
    const url = catalog && assetUrl(catalog, assetId);
    if (url) setVars(element, { [name]: `url("${url}")` });
  }
  return element;
}

/** The lit linen leaf; at most one per window. */
export function paper(className: string, ...kids: Kid[]): HTMLElement {
  return h(
    'div',
    `rl-paper ${className}`,
    {},
    h('div', 'rl-paper__sheet', { 'aria-hidden': true }),
    clasp('l'),
    clasp('r'),
    h('div', 'rl-paper__body', {}, ...kids),
  );
}

// --- controls ---------------------------------------------------------------------------------------

export const keyCap = (text: string): HTMLElement => h('kbd', 'rl-key', {}, text);

export function closeButton(label: string, close: () => void): HTMLButtonElement {
  const button = h(
    'button',
    'rl-close',
    {
      type: 'button',
      'aria-label': label,
      title: isTouchMode() ? label : `${label} (Esc)`,
      'data-ui-sound': 'off',
    },
    lineIcon('close'),
  );
  button.addEventListener('click', close);
  return button;
}

export type ButtonKind = 'ink' | 'iron' | 'danger' | 'primary';

export function textButton(kind: ButtonKind, press: () => void, ...kids: Kid[]): HTMLButtonElement {
  const button = h('button', `rl-btn rl-btn--${kind}`, { type: 'button' }, ...kids);
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') !== 'true') press();
  });
  return button;
}

export const setOff = (element: Element, off: boolean): void =>
  element.setAttribute('aria-disabled', String(off));

export interface PrimaryState {
  text: string;
  /** Amount after the coin, null = none. */
  money?: number | null;
  /** V3: what else it costs, behind the money. */
  more?: Kid;
  off?: boolean;
  busy?: boolean;
  /** `Enter` does something else now: no key cap. */
  keyless?: boolean;
}

export interface PrimaryButton {
  readonly element: HTMLButtonElement;
  set(state: PrimaryState): void;
}

/** The one gold button of a window: key, verb, price. Off = the reason is its label. */
export function primaryButton(keyText: string, press: () => void): PrimaryButton {
  const key = keyCap(keyText);
  const label = h('span', 'rl-btn__label');
  const amount = h('span', 'rl-btn__amount');
  const element = h('button', 'rl-btn rl-btn--primary', { type: 'button' }, key, label, amount);
  element.addEventListener('click', () => {
    if (element.getAttribute('aria-disabled') !== 'true') press();
  });
  return {
    element,
    set({ text, money: gold = null, more = null, off = false, busy = false, keyless = false }) {
      setText(label, text);
      setKids(amount, gold !== null && [coin(), h('span', '', {}, num(gold))], more);
      setOff(element, off || busy);
      element.classList.toggle('is-busy', busy);
      key.hidden = off || busy || keyless;
    },
  };
}

export interface TabStrip<Id extends string> {
  readonly element: HTMLElement;
  select(id: Id): void;
  /** Counter pill, null hides it. */
  count(id: Id, text: string | null): void;
  /** The tab next to the focused one (arrow keys), null when no tab has the focus. */
  beside(step: -1 | 1): Id | null;
  focus(id: Id): void;
}

export function tabStrip<Id extends string>(
  label: string,
  tabs: readonly { id: Id; text: string; className?: string }[],
  pick: (id: Id) => void,
): TabStrip<Id> {
  const views = tabs.map(({ id, text, className = '' }) => {
    const count = h('span', 'rl-tab__count');
    count.hidden = true;
    const button = h(
      'button',
      `rl-tab ${className}`.trimEnd(),
      { type: 'button', role: 'tab', 'aria-selected': false, tabindex: -1, 'data-tab': id },
      h('span', '', {}, text),
      count,
    );
    button.addEventListener('click', () => pick(id));
    return { id, button, count };
  });
  const viewOf = (id: Id) => views.find((view) => view.id === id);
  return {
    element: h(
      'div',
      'rl-tabs',
      { role: 'tablist', 'aria-label': label },
      views.map(({ button }) => button),
    ),
    select(id) {
      for (const view of views) {
        view.button.setAttribute('aria-selected', String(view.id === id));
        view.button.tabIndex = view.id === id ? 0 : -1;
      }
    },
    count(id, text) {
      const view = viewOf(id);
      if (!view) return;
      view.count.hidden = text === null;
      setText(view.count, text ?? '');
    },
    beside(step) {
      const shown = views.filter(({ button }) => button.offsetParent !== null);
      const at = shown.findIndex(({ button }) => button === document.activeElement);
      return at < 0 ? null : (shown[(at + step + shown.length) % shown.length]?.id ?? null);
    },
    focus: (id) => viewOf(id)?.button.focus({ preventScroll: true }),
  };
}

/**
 * Bronze scrollbar and, while the list goes on below, a shade with a chevron over its last row (a
 * script-free sticky last child, so nothing measures while scrolling). Returns the update for new
 * content.
 */
export function scrollFade(list: HTMLElement): () => void {
  const cue = h(
    list instanceof HTMLOListElement ? 'li' : 'span',
    'rl-more',
    { 'aria-hidden': true },
    chevron(),
  );
  list.classList.add('rl-scroll');
  const update = () => {
    if (list.lastChild !== cue) list.append(cue);
    list.classList.toggle('is-more-up', list.scrollTop > 2);
    list.classList.toggle(
      'is-more-down',
      list.scrollTop + list.clientHeight < list.scrollHeight - 2,
    );
  };
  list.addEventListener('scroll', update, { passive: true });
  return update;
}

// --- things and money -------------------------------------------------------------------------------

/** An amount with the coin; read out with its word. */
export function money(amount: number, t: Translate): HTMLElement {
  return h(
    'span',
    'rl-money',
    {},
    h('span', '', { 'aria-hidden': true }, num(amount)),
    coin(),
    h('span', 'rl-sr', {}, t('ui.common.gold', { amount })),
  );
}

/** `--rarity` of everything that carries the colour of an item. */
export const setRarity = (element: HTMLElement, color: string): void =>
  setVars(element, { '--rarity': color });

export function itemSlot(
  item: Pick<ItemCatalogEntry, 'id' | 'icon'>,
  qty = 1,
  className = '',
): HTMLElement {
  return h(
    'span',
    `rl-slot ${className}`.trimEnd(),
    {},
    itemArt(item.id, item.icon),
    qty > 1 && h('span', 'rl-slot__qty', {}, num(qty)),
  );
}

/** An empty place; `ghost` = silhouette of what belongs there. */
export const emptySlot = (ghost?: Node): HTMLElement =>
  h('span', 'rl-slot rl-slot--empty', {}, ghost);

export const stamp = (text: string): HTMLElement =>
  h('span', 'rl-stamp', { 'aria-hidden': true }, leaf(), h('b', '', {}, text));

// --- people ------------------------------------------------------------------------------------------

type Person = Pick<NpcGuideEntry, 'id' | 'role' | 'roleKey'>;

/** Role icon and words on the cloth of the role. */
export const pennant = (person: Person, t: Translate): HTMLElement =>
  h(
    'span',
    `rl-pennant cloth--${person.role}`,
    {},
    lineIcon(ROLE_ICONS[person.role]),
    t(person.roleKey),
  );

/**
 * The bronze arch with the painted portrait of a person. Without one (or when it fails to load) the
 * emblem of the role stands on the cloth.
 */
export function niche(person: Person, className: string): HTMLElement {
  const emblem = () => h('span', 'rl-niche__emblem', {}, lineIcon(ROLE_ICONS[person.role]));
  const stage = h('div', 'rl-niche__stage');
  const url = npcPortraitUrl(person.id);
  if (url === null) stage.append(emblem());
  else {
    const image = h('img', 'rl-niche__portrait', { alt: '', draggable: 'false' });
    // The sign of the role stands in the arch until the painting is there, never a bare curtain.
    const waiting = emblem();
    waiting.classList.add('is-waiting');
    image.addEventListener('load', () =>
      whenDecoded(image, () => {
        image.classList.add('is-loaded');
        waiting.remove();
      }),
    );
    image.addEventListener('error', () => stage.replaceChildren(waiting));
    image.src = url;
    stage.append(waiting, image);
  }
  return h(
    'div',
    `rl-niche ${className} cloth--${person.role}`,
    { 'aria-hidden': true },
    h(
      'div',
      'rl-niche__arch',
      {},
      h('span', 'rl-niche__cloth'),
      stage,
      h('span', 'rl-niche__lamp'),
    ),
    h('span', 'rl-niche__sill'),
    h('span', 'rl-niche__badge', {}, lineIcon(ROLE_ICONS[person.role])),
  );
}
