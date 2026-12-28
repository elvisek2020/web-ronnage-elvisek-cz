/**
 * M6.2 travel and discovery DOM (docs/milestones/M6.2.md §12.2, docs/modules/client-travel.md):
 * the waystone panel (when standing at a known stone), the channel bar, the screen veil (a soft
 * turquoise pulse while channelling, a flash on arrival) and the discovery toasts (a rune ring,
 * the name in Cinzel). Mounted into the world HUD element; no HUD element of the earlier
 * milestones is restyled. Nothing here is unit-tested (DOM, timers); the logic is in
 * `travel-model.ts`.
 */
import type { Translate } from '../../i18n/translator';
import type { QuestMarkKind } from '@ronnage/shared';
import { button, el } from '../dom';
import { questMark } from '../ledger';
import type { TravelRest, TravelText } from './travel-model';
import './travel.css';

export interface TravelPanelStone {
  id: string;
  name: string;
  /** Recommended levels of the region around the stone ("úr. 8–11"), null when none. */
  levels: string | null;
  /** M6.1: from here the goal of the tracked quest is nearest: its mark and what to do there. */
  quest?: { kind: QuestMarkKind; goal: string };
}

export interface TravelPanelView {
  /** The stone the character stands at: the title says it, the list has the others. */
  hereName: string;
  stones: TravelPanelStone[];
  /** M6.3: names of the stones still to be found: one row that opens on a click. */
  undiscovered: string[];
  /** The stones recharge: seconds left and how far they are (0–1), null when ready. */
  cooldown: TravelRest | null;
  mapKey: string;
}

export interface DiscoveryToastView {
  kind: 'waystone' | 'landmark' | 'vista';
  name: string;
  text: TravelText;
}

export interface TravelUi {
  readonly elements: HTMLElement[];
  showPanel(view: TravelPanelView | null): void;
  /** Channel bar: start (remaining of total ms) or hide (null). */
  showChannel(
    channel: {
      name: string;
      portal: boolean;
      meet?: string | undefined;
      remainingMs: number;
      totalMs: number;
    } | null,
  ): void;
  /** Short flash of the whole screen (arrival). */
  flash(): void;
  toast(view: DiscoveryToastView): void;
  /** M6.1: the toast on screen goes at once (another moment has the lane). */
  hideToast(): void;
  destroy(): void;
}

export interface TravelUiOptions {
  t: Translate;
  travel: (stoneId: string) => void;
  openMap: () => void;
}

/** How long one discovery toast stays (ms) and its fade (ms). */
export const DISCOVERY_TOAST_MS = 4_600;
const TOAST_FADE_MS = 450;
const FLASH_MS = 900;

/** Leaves an unchanged text alone (no needless layout, no repeated announcement). */
function setText(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  for (const child of children) node.append(child);
  return node;
}

/** The rune ring of the toast: two dashed rings and eight rune ticks (CSS turns them). */
function runeRing(): SVGSVGElement {
  const ticks: SVGElement[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const x1 = Math.sin(a) * 38;
    const y1 = -Math.cos(a) * 38;
    const x2 = Math.sin(a) * 46;
    const y2 = -Math.cos(a) * 46;
    ticks.push(
      svg('line', {
        x1: x1.toFixed(2),
        y1: y1.toFixed(2),
        x2: x2.toFixed(2),
        y2: y2.toFixed(2),
        class: 'discovery-toast__tick',
      }),
    );
  }
  return svg(
    'svg',
    { class: 'discovery-toast__ring', viewBox: '-50 -50 100 100', 'aria-hidden': 'true' },
    svg('circle', { r: '42', class: 'discovery-toast__ring-outer' }),
    svg('g', { class: 'discovery-toast__ticks' }, ...ticks),
    svg('circle', { r: '30', class: 'discovery-toast__ring-inner' }),
    // A standing stone with a carved rune.
    svg('path', {
      d: 'M-10,17 L-12,-6 L-4,-19 L5,-20 L12,-7 L10,17 Z',
      class: 'discovery-toast__glyph',
    }),
    svg('path', { d: 'M0,-12 L0,10 M0,-4 L-5,-9 M0,2 L5,-3', class: 'discovery-toast__rune' }),
  );
}

export function createTravelUi(options: TravelUiOptions): TravelUi {
  const { t } = options;

  // --- panel --------------------------------------------------------------------------------
  // The kind of the panel is visually hidden in a short, narrow column (travel.css, M4.13).
  const panelStone = el('span');
  const panelTitle = el(
    'h3',
    { className: 'travel-panel__title' },
    el('span', { className: 'travel-panel__kind', text: `${t('ui.travel.panel_title')} · ` }),
    panelStone,
  );
  const panelHint = el('p', { className: 'travel-panel__hint', text: t('ui.travel.panel_hint') });
  const list = el('ul', { className: 'travel-panel__list' });
  const cooldownText = el('p', { className: 'travel-panel__cooldown-text' });
  const cooldownFill = el('span', { className: 'travel-panel__charge-fill' });
  const cooldown = el(
    'div',
    { className: 'travel-panel__cooldown' },
    cooldownText,
    el(
      'span',
      { className: 'travel-panel__charge', attrs: { 'aria-hidden': 'true' } },
      cooldownFill,
    ),
  );
  /** Buttons of the reachable stones: the countdown runs on them, the rows stay the same nodes. */
  const goButtons: { button: HTMLButtonElement; rest: HTMLElement; levels: string }[] = [];
  let showUndiscovered = false;
  const mapButton = button('', () => options.openMap(), 'button button--small travel-panel__map');
  // A pointer click must not keep the focus (like the window buttons, hud-menu.ts): Space and the
  // world keys keep working after the map closes. Keyboard activation (`detail` 0) keeps it.
  mapButton.addEventListener('mousedown', (event) => event.preventDefault());
  mapButton.addEventListener('click', (event) => {
    if (event.detail > 0) mapButton.blur();
  });
  const panel = el(
    'section',
    {
      className: 'travel-panel',
      attrs: { role: 'region', 'aria-label': t('ui.travel.panel_title') },
    },
    el(
      'header',
      { className: 'travel-panel__header' },
      el('span', { className: 'travel-panel__rune', attrs: { 'aria-hidden': 'true' } }),
      panelTitle,
    ),
    panelHint,
    cooldown,
    list,
    mapButton,
  );
  panel.hidden = true;
  const slot = el('div', { className: 'travel-slot' }, panel);
  let listKey = '';

  const drawList = ({ stones, undiscovered }: TravelPanelView) => {
    goButtons.length = 0;
    const rows = stones.map((stone) => {
      const rest = el('span', { className: 'travel-panel__levels' });
      const name = el('span', { className: 'travel-panel__name', text: stone.name });
      const words = stone.quest ? t('ui.quests.nearest_stone', { goal: stone.quest.goal }) : '';
      if (stone.quest) {
        name.append(
          el(
            'span',
            { className: 'travel-panel__quest', attrs: { role: 'img', 'aria-label': words } },
            questMark(stone.quest.kind, true),
          ),
        );
      }
      const go = el(
        'button',
        {
          className: 'travel-panel__go',
          attrs: { type: 'button', 'aria-label': t('ui.travel.travel_to', { name: stone.name }) },
        },
        name,
        rest,
      );
      go.addEventListener('click', () => options.travel(stone.id));
      goButtons.push({ button: go, rest, levels: stone.levels ?? '' });
      const row = el('li', { className: 'travel-panel__stone travel-panel__stone--travel' }, go);
      if (words) row.title = words;
      return row;
    });
    if (undiscovered.length > 0) {
      const names = el(
        'ul',
        { className: 'travel-panel__names', attrs: { id: 'travel-undiscovered' } },
        ...undiscovered.map((name) => el('li', { text: name })),
      );
      const more = el('button', {
        className: 'travel-panel__more',
        text: t('ui.travel.undiscovered_count', { count: undiscovered.length }),
        attrs: { type: 'button', 'aria-controls': 'travel-undiscovered' },
      });
      const sync = () => {
        names.hidden = !showUndiscovered;
        more.setAttribute('aria-expanded', String(showUndiscovered));
      };
      more.addEventListener('mousedown', (event) => event.preventDefault());
      more.addEventListener('click', () => {
        showUndiscovered = !showUndiscovered;
        sync();
      });
      sync();
      rows.push(
        el('li', { className: 'travel-panel__stone travel-panel__stone--unknown' }, more, names),
      );
    }
    list.replaceChildren(...rows);
  };

  // --- channel bar --------------------------------------------------------------------------
  const fill = el('span', { className: 'travel-channel__fill' });
  const label = el('span', { className: 'travel-channel__label' });
  const channel = el(
    'div',
    { className: 'travel-channel', attrs: { role: 'status', 'aria-live': 'polite' } },
    el('div', { className: 'travel-channel__bar' }, fill, label),
    el('p', { className: 'travel-channel__hint', text: t('ui.travel.channel_hint') }),
  );
  channel.hidden = true;

  // --- veil ---------------------------------------------------------------------------------
  const veil = el('div', { className: 'travel-veil', attrs: { 'aria-hidden': 'true' } });
  let flashTimer: ReturnType<typeof setTimeout> | null = null;

  // --- discovery toasts ---------------------------------------------------------------------
  const toastHost = el('div', {
    className: 'discovery-toasts',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const queue: DiscoveryToastView[] = [];
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let showing = false;

  const nextToast = () => {
    const view = queue.shift();
    if (!view) {
      showing = false;
      return;
    }
    showing = true;
    const node = el(
      'div',
      { className: `discovery-toast discovery-toast--${view.kind}` },
      runeRing(),
      el('p', { className: 'discovery-toast__kicker', text: t('ui.discovery.toast_title') }),
      el('p', { className: 'discovery-toast__name', text: view.name }),
      el('p', { className: 'discovery-toast__text', text: t(view.text.key, view.text.params) }),
    );
    toastHost.replaceChildren(node);
    // Next frame: start the entry transition.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => node.classList.add('discovery-toast--in'));
    } else node.classList.add('discovery-toast--in');
    toastTimer = setTimeout(() => {
      node.classList.remove('discovery-toast--in');
      node.classList.add('discovery-toast--out');
      toastTimer = setTimeout(() => {
        node.remove();
        toastTimer = null;
        nextToast();
      }, TOAST_FADE_MS);
    }, DISCOVERY_TOAST_MS);
  };

  return {
    elements: [veil, slot, channel, toastHost],
    showPanel(view) {
      if (!view) {
        panel.hidden = true;
        showUndiscovered = false;
        listKey = '';
        return;
      }
      panel.hidden = false;
      panelStone.textContent = view.hereName;
      const key = JSON.stringify([view.stones, view.undiscovered]);
      if (key !== listKey) {
        listKey = key;
        drawList(view);
      }
      const { cooldown: wait } = view;
      cooldown.hidden = wait === null;
      // One line: how to travel, or how long until then.
      panelHint.hidden = wait !== null;
      if (wait) {
        setText(cooldownText, t('ui.travel.cooldown', { seconds: wait.seconds }));
        cooldownFill.style.transform = `scaleX(${wait.share.toFixed(3)})`;
      }
      for (const { button: go, rest, levels } of goButtons) {
        go.disabled = wait !== null;
        setText(rest, wait ? t('ui.travel.seconds', { seconds: wait.seconds }) : levels);
      }
      setText(mapButton, t('ui.travel.open_map', { key: view.mapKey }));
    },
    showChannel(next) {
      if (!next) {
        channel.hidden = true;
        veil.classList.remove('travel-veil--channel');
        fill.style.transition = 'none';
        return;
      }
      channel.hidden = false;
      veil.classList.add('travel-veil--channel');
      const words = next.portal ? 'ui.portal.channel' : 'ui.travel.channel';
      // D1: with whom, not where: that is a stone the player did not choose.
      label.textContent = next.meet
        ? t('ui.party.meeting', { name: next.meet })
        : t(words, { name: next.name });
      const start = next.totalMs > 0 ? 1 - next.remainingMs / next.totalMs : 1;
      fill.style.transition = 'none';
      fill.style.transform = `scaleX(${start.toFixed(4)})`;
      // Force the start value, then run to 1 over the remaining time (compositor-only animation).
      void fill.offsetWidth;
      fill.style.transition = `transform ${Math.max(0, Math.round(next.remainingMs))}ms linear`;
      fill.style.transform = 'scaleX(1)';
    },
    flash() {
      veil.classList.remove('travel-veil--flash');
      void veil.offsetWidth;
      veil.classList.add('travel-veil--flash');
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        veil.classList.remove('travel-veil--flash');
        flashTimer = null;
      }, FLASH_MS);
    },
    toast(view) {
      queue.push(view);
      if (!showing) nextToast();
    },
    hideToast() {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = null;
      toastHost.replaceChildren();
      nextToast();
    },
    destroy() {
      if (toastTimer) clearTimeout(toastTimer);
      if (flashTimer) clearTimeout(flashTimer);
      toastTimer = null;
      flashTimer = null;
      queue.length = 0;
      for (const node of [veil, slot, channel, toastHost]) node.remove();
    },
  };
}
