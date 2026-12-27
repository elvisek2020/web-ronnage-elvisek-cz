/**
 * V3 (docs/modules/client-buckles.md): the tab „Přezky“ of the talk with a smith who tempers them. The words of the smith on the leaf, under them the seven
 * places as they stand in the window „Postava“, each with its step, what the next one adds and what it costs, and one gold button for the chosen place that
 * says why it cannot be pressed. Everything is what the server said last (`OwnSteps`, the bag); while a step is asked for nothing changes. A price above
 * `confirmShare` of the purse is asked about once.
 */
import '../quests/quest-page.css';
import './buckles.css';
import type { BuckleRules, ItemCatalog } from '@ronnage/content-schema';
import type { EquipSlotName } from '@ronnage/protocol';
import { sameBuckles } from '@ronnage/shared';
import {
  buckleObstacle,
  buckleSum,
  leadingPlace,
  placeOf,
  stepName,
  type NextStep,
  type OwnSteps,
} from '../../buckles/buckle-model';
import type { BuckleNet, BuckleOutcome } from '../../buckles/buckle-net';
import type { Translate } from '../../i18n/translator';
import type { InventoryModel } from '../../inventory/inventory-model';
import { catalogItem } from '../../inventory/item-catalog';
import { rarityColor } from '../../inventory/loot-model';
import type { TalkTabContent, TalkTabHost } from '../../npc/contracts';
import { EQUIP_LEFT, EQUIP_RIGHT, equipMove } from '../character-window/character-window-model';
import { EQUIP_SLOT_ICONS, itemIcon } from '../inventory/item-icons';
import {
  bindShort,
  emptySlot,
  focusOn,
  h,
  itemSlot,
  money,
  num,
  paper,
  pressesButton,
  primaryButton,
  scrollFade,
  setKids,
  setRarity,
  setText,
  textButton,
} from '../ledger';
import { spoken } from '../npc/spoken';
import { bucklesText } from './words';

export interface BuckleTabOptions {
  readonly t: Translate;
  readonly npcId: string;
  readonly rules: BuckleRules;
  readonly classId: string;
  readonly host: TalkTabHost;
  readonly items: ItemCatalog | null;
  readonly bag: Pick<InventoryModel, 'currency' | 'entries' | 'equipped' | 'subscribe'>;
  readonly level: () => number;
  /** Null = the server says nothing about buckles. */
  readonly steps: () => OwnSteps | null;
  readonly net: Pick<BuckleNet, 'start' | 'busy'>;
  /** A price above this share of the purse is asked about (`confirm_price_share` of the shops). */
  readonly confirmShare: number;
  /** The place that was chosen when the tab was left, null = none yet. */
  readonly chosen?: EquipSlotName | null;
  /** The step is there: coins, a nod. */
  readonly tempered: () => void;
}

export interface BuckleTab extends TalkTabContent {
  readonly chosen: EquipSlotName;
  /** Steps, bag or level changed. */
  refresh(): void;
  settled(outcome: BuckleOutcome): void;
}

interface PlaceView {
  readonly slot: EquipSlotName;
  readonly button: HTMLButtonElement;
  readonly picture: HTMLElement;
  readonly pips: readonly HTMLElement[];
  readonly adds: HTMLElement;
  readonly price: HTMLElement;
}

export function createBuckleTab(options: BuckleTabOptions): BuckleTab {
  const { t, rules, classId, host, items, bag, net } = options;
  const [, person = ''] = options.npcId.split('.');
  let chosen = options.chosen ?? leadingPlace(rules, options.steps() ?? {});
  /** The price is large: the button asks before it sends. */
  let asks = false;
  /** The steps that are drawn. */
  let seen: OwnSteps = {};
  /** Under the places, until something is chosen or asked again. */
  let note: { readonly text: string; readonly bad: boolean } | null = null;

  // --- pieces ------------------------------------------------------------------------------------

  const grain = items ? catalogItem(items, rules.grain) : undefined;
  const grainIcon = () => {
    const slot = itemSlot(grain ?? { id: rules.grain, icon: 'ember_grain' }, 1, 'bk-grain');
    slot.setAttribute('aria-hidden', 'true');
    return slot;
  };
  const grains = (count: number) =>
    h(
      'span',
      'bk-grains',
      {},
      h('span', '', { 'aria-hidden': true }, num(count)),
      grainIcon(),
      h('span', 'rl-sr', {}, t('ui.buckles.grains', { count })),
    );
  const price = ({ gold, grains: count }: Pick<NextStep, 'gold' | 'grains'>) => [
    money(gold, t),
    grains(count),
  ];

  const views = new Map<EquipSlotName, PlaceView>();
  const placeButton = (slot: EquipSlotName): HTMLElement => {
    const picture = h('span', 'bk-place__picture', { 'aria-hidden': true });
    const pips = rules.steps.map(() => h('i', ''));
    const adds = h('small', 'bk-place__adds');
    const cost = h('span', 'bk-place__price');
    const button = h(
      'button',
      'bk-place',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': false,
        tabindex: -1,
        'data-place': slot,
        'data-ui-sound': 'off',
      },
      picture,
      h(
        'span',
        'bk-place__text',
        {},
        h(
          'span',
          'bk-place__head',
          {},
          h('b', '', {}, t(`ui.inventory.slot.${slot}`)),
          h('span', 'bk-pips', { 'aria-hidden': true }, pips),
        ),
        adds,
      ),
      cost,
    );
    button.addEventListener('click', () => choose(slot));
    views.set(slot, { slot, button, picture, pips, adds, price: cost });
    return button;
  };
  const purse = h('p', 'bk-purse');
  const column = (className: string, ...kids: HTMLElement[]) => h('div', className, {}, kids);
  const places = h(
    'div',
    'bk-places',
    { role: 'radiogroup', 'aria-label': t('ui.buckles.places') },
    column('bk-column', ...EQUIP_LEFT.map(placeButton)),
    // Nothing is worn across from the head: what the player has stands there.
    column('bk-column', purse, ...EQUIP_RIGHT.map(placeButton)),
  );

  const fade = scrollFade(places);
  const gold = primaryButton(host.confirmKey(), () => press());
  const away = textButton('iron', () => ask(false), t('ui.buckles.cancel'));
  const said = h('span', 'bk-note', { role: 'status' });
  const element = h(
    'div',
    'bk',
    {},
    paper('dlg-paper dlg-paper--say', spoken(bindShort(t(`npc_text.${person}.buckles`)))),
    places,
    h('div', 'dlg-actions bk-actions', {}, gold.element, away, said),
  );

  // --- state -------------------------------------------------------------------------------------

  const nextOf = (slot: EquipSlotName) => placeOf(rules, classId, options.steps() ?? {}, slot).next;
  const grainsInBag = () =>
    bag.entries().reduce((sum, { itemId, qty }) => sum + (itemId === rules.grain ? qty : 0), 0);
  const purseNow = () => ({ gold: bag.currency, grains: grainsInBag(), level: options.level() });

  function choose(slot: EquipSlotName, ring = false): void {
    if (!net.busy) {
      if (asks) host.changed();
      chosen = slot;
      asks = false;
      note = null;
      draw();
    }
    if (ring) focusOn(views.get(chosen)?.button);
    else host.focus(views.get(chosen)?.button);
  }

  function ask(on: boolean): void {
    asks = on;
    host.changed();
    draw();
    // Another `F` or `Enter` must not pay: the safe one has the focus.
    host.focus(on ? away : views.get(chosen)?.button);
  }

  function press(): void {
    const next = nextOf(chosen);
    if (net.busy || !next || buckleObstacle(rules, next, purseNow())) return;
    if (!asks && next.gold > bag.currency * options.confirmShare) {
      ask(true);
      return;
    }
    asks = false;
    note = net.start({ slot: chosen, step: next.step, total: next.gold })
      ? null
      : { text: t('error.inventory.busy'), bad: true };
    draw();
    host.focus(gold.element);
  }

  // --- drawing -----------------------------------------------------------------------------------

  function drawPlace(view: PlaceView, steps: OwnSteps): void {
    const { slot, button } = view;
    const place = placeOf(rules, classId, steps, slot);
    const worn = bag.equipped(slot);
    const item = worn && items ? catalogItem(items, worn.itemId) : undefined;
    const key = item?.id ?? '';
    // A picture that is built again would flash.
    if (view.picture.dataset.item !== key || view.picture.childElementCount === 0) {
      view.picture.dataset.item = key;
      const picture = item ? itemSlot(item) : emptySlot(itemIcon(EQUIP_SLOT_ICONS[slot]));
      if (item) setRarity(picture, rarityColor(items, item.rarity));
      setKids(view.picture, picture);
    }
    view.pips.forEach((pip, i) => pip.classList.toggle('is-on', i < place.step));
    button.classList.toggle('is-full', place.next === null);
    button.classList.toggle('is-chosen', slot === chosen);
    button.setAttribute('aria-checked', String(slot === chosen));
    button.tabIndex = slot === chosen ? 0 : -1;
    const adds = place.next
      ? bucklesText(place.next.adds, t)
      : bucklesText(buckleSum(rules, classId, steps, slot), t);
    setText(view.adds, adds);
    const cost = place.next ? `${place.next.gold} ${place.next.grains}` : '';
    if (view.price.dataset.cost !== cost) {
      view.price.dataset.cost = cost;
      setKids(view.price, place.next ? price(place.next) : t('ui.buckles.whole'));
    }
    const now =
      place.step === 0
        ? t('ui.buckles.no_step')
        : t('ui.buckles.has_step', { step: stepName(place.step) });
    const then = place.next
      ? t('ui.buckles.next_step', {
          step: stepName(place.next.step),
          adds,
          gold: place.next.gold,
          grains: place.next.grains,
        })
      : t('ui.buckles.full');
    button.setAttribute('aria-label', `${t(`ui.inventory.slot.${slot}`)}: ${now}. ${then}`);
  }

  function drawButton(steps: OwnSteps | null): void {
    const next = nextOf(chosen);
    away.hidden = !asks;
    if (net.busy) gold.set({ text: t('ui.buckles.working'), busy: true });
    else if (steps === null) gold.set({ text: t('error.buckles.unavailable'), off: true });
    else if (!next) gold.set({ text: t('ui.buckles.full'), off: true });
    else {
      const obstacle = buckleObstacle(rules, next, purseNow());
      if (obstacle) gold.set({ text: t(obstacle.i18nKey, obstacle.params), off: true });
      else
        gold.set({
          text: asks
            ? t('ui.buckles.confirm')
            : t('ui.buckles.temper', { step: stepName(next.step) }),
          money: next.gold,
          // On the button the picture stands first, as that of the money.
          more: h('span', 'bk-grains', {}, grainIcon(), num(next.grains)),
          keyless: asks,
        });
    }
  }

  function drawNote(steps: OwnSteps): void {
    const sum = buckleSum(rules, classId, steps);
    const text = asks
      ? t('ui.buckles.question')
      : (note?.text ?? (sum.length > 0 ? t('ui.buckles.sum', { stats: bucklesText(sum, t) }) : ''));
    setText(said, bindShort(text));
    said.classList.toggle('is-bad', !asks && note?.bad === true);
    said.classList.toggle('is-quiet', !asks && note === null);
  }

  function draw(): void {
    const steps = options.steps();
    seen = steps ?? {};
    // What cannot be paid any more is not asked about.
    const next = nextOf(chosen);
    if (asks && (steps === null || !next || buckleObstacle(rules, next, purseNow()))) {
      asks = false;
      if (document.activeElement === away) host.focus(views.get(chosen)?.button);
    }
    for (const view of views.values()) drawPlace(view, steps ?? {});
    places.classList.toggle('is-busy', net.busy);
    setKids(
      purse,
      h('span', '', {}, t('ui.buckles.purse')),
      money(bag.currency, t),
      grains(grainsInBag()),
    );
    drawButton(steps);
    drawNote(steps ?? {});
    fade();
    // Once it stands in the window and has its size.
    globalThis.requestAnimationFrame?.(fade);
  }

  draw();
  const stop = bag.subscribe(draw);

  return {
    element,
    get chosen() {
      return chosen;
    },
    refresh() {
      // „Maybe it is there“: now it is known.
      if (note?.bad && !sameBuckles(options.steps() ?? {}, seen)) note = null;
      draw();
    },
    settled(outcome) {
      host.changed();
      if (outcome.kind === 'done') {
        const { slot, step } = outcome.request;
        const added = placeOf(rules, classId, { [slot]: step - 1 }, slot).next?.adds ?? [];
        note = {
          text: t('ui.buckles.tempered', { step: stepName(step), adds: bucklesText(added, t) }),
          bad: false,
        };
        const { button } = views.get(slot)!;
        button.classList.remove('is-fresh');
        // Starts the glow again for a second step in a row.
        void button.offsetWidth;
        button.classList.add('is-fresh');
        options.tempered();
      } else note = { text: t(outcome.i18nKey, outcome.params), bad: true };
      draw();
    },
    keys(event) {
      if (event.key === 'Enter') {
        // The focused button is the browser's; a place is only a choice.
        if (pressesButton(element) && !document.activeElement?.matches('[role="radio"]'))
          return false;
        gold.element.click();
        return true;
      }
      if (asks && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        focusOn(document.activeElement === away ? gold.element : away);
        return true;
      }
      const to = equipMove(event.key, chosen);
      if (to === null) return false;
      choose(to, true);
      views.get(to)?.button.scrollIntoView({ block: 'nearest' });
      return true;
    },
    escape() {
      if (!asks) return false;
      ask(false);
      return true;
    },
    focus: () => host.focus(views.get(chosen)?.button),
    destroy: stop,
  };
}
