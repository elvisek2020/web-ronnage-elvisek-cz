/**
 * „Na lištu“ on a phone (docs/modules/client-phone.md): the bar lies under every window there, so the player picks the place on a
 * picture of it. A tap puts the thing there, by the rules of a drop (`SkillBar.drop`); „Uvolnit místo“ makes the next tap clear one.
 */
import { HOTBAR_PAGE_SLOTS } from '@ronnage/content-schema';
import type { HotbarEntry } from '@ronnage/protocol';
import type { Translate } from '../../../i18n/translator';
import { pageOfPlace, pagesOf, placeOf } from '../../../skills/bar-pages';
import {
  actionBarModel,
  slotArt,
  type ActionBarState,
  type ActionSlotModel,
} from '../../action-bar';
import type { CombatHud } from '../../combat-hud';
import { el } from '../../dom';
import { sameEntry } from '../../hotbar-drag';
import { icon } from '../../icons';
import { createOverlayHost } from '../../overlay';
import { pressable, setAttr } from '../press';
import './place-picker.css';

/** The second tap of a quick pair must not hit what has just come under the finger (ms). */
export const QUIET_MS = 300;

type Bar = readonly (HotbarEntry | null)[];

const lies = (bar: Bar, entry: HotbarEntry) => bar.findIndex((held) => sameEntry(held, entry));

/** The page to begin with: where the thing lies, else the one with the first free place. */
export function firstPage(bar: Bar, entry: HotbarEntry): number {
  const at = lies(bar, entry);
  return pageOfPlace(Math.max(at < 0 ? bar.indexOf(null) : at, 0));
}

/** What a tap does now, as `dropMessages` will do it. */
export function pickerHint(bar: Bar, entry: HotbarEntry, clearing: boolean): string {
  if (clearing) return 'ui.phone_bar.hint_clear';
  if (lies(bar, entry) >= 0) return 'ui.phone_bar.hint_move';
  return bar.includes(null) ? 'ui.phone_bar.hint_place' : 'ui.phone_bar.hint_full';
}

export interface PlacePickerOptions {
  readonly t: Translate;
  /** The world screen; the sheet lies over everything in it. */
  readonly screen: HTMLElement;
  readonly combat: Pick<CombatHud, 'addView'>;
  readonly place: (slot: number, entry: HotbarEntry, name: string) => void;
  readonly clear: (slot: number) => void;
}

export interface PlacePicker {
  readonly isOpen: boolean;
  open(entry: HotbarEntry): void;
  close(): void;
}

export function createPlacePicker(options: PlacePickerOptions): PlacePicker {
  const { t, screen, combat } = options;
  const layer = el('div', { className: 'phone-place' });
  const overlays = createOverlayHost(layer, () =>
    [...screen.children].filter((child): child is HTMLElement => child !== layer),
  );

  const open = (entry: HotbarEntry) => {
    overlays.closeAll();
    let state: Readonly<ActionBarState> | null = null;
    let page = 0;
    let clearing = false;
    let quietUntil = 0;
    const quiet = () => (quietUntil = performance.now() + QUIET_MS);

    const face = el('span', { className: 'phone-place__face', attrs: { 'aria-hidden': 'true' } });
    const name = el('strong', { className: 'phone-place__name' });
    const hint = el('p', { className: 'phone-place__hint', attrs: { 'aria-live': 'polite' } });
    const cross = el(
      'button',
      {
        className: 'phone-place__close',
        attrs: { type: 'button', 'aria-label': t('ui.phone_bar.close') },
      },
      icon('close'),
    );
    pressable(cross, () => overlays.closeAll());

    const places = Array.from({ length: HOTBAR_PAGE_SLOTS }, (_, key) => {
      const button = el('button', {
        className: 'phone-place__slot',
        attrs: { type: 'button', 'data-testid': `phone-place-${key + 1}` },
      });
      let drawn: string | null = null;
      pressable(button, () => {
        const slot = placeOf(page, key);
        if (!state || slot >= state.entries.length) return;
        if (clearing) {
          if (state.entries[slot] === null) return;
          clearing = false;
          quiet();
          options.clear(slot);
          draw();
          return;
        }
        overlays.closeAll();
        options.place(slot, entry, name.textContent);
      });
      return {
        button,
        write(model: ActionSlotModel | undefined, own: boolean) {
          button.hidden = !model;
          if (!model) return;
          const empty = model.kind === 'empty';
          button.classList.toggle('is-empty', empty);
          button.classList.toggle('is-own', own);
          button.classList.toggle('is-locked', model.locked);
          setAttr(button, 'aria-disabled', String(clearing && empty));
          const what = t(model.labelKey);
          setAttr(button, 'aria-label', t('ui.phone_bar.place', { place: key + 1, what }));
          setAttr(button, 'title', empty ? null : what);
          const now = [model.labelKey, model.item?.itemId, model.formId, model.item?.count].join();
          if (now === drawn) return;
          drawn = now;
          const art = slotArt(model, 'phone-place__art');
          const count = model.item
            ? el('span', { className: 'phone-place__count', text: String(model.item.count) })
            : null;
          const best = model.draught ? icon('star', 'icon phone-place__best') : null;
          button.replaceChildren(...[art, count, best].filter((part) => part !== null));
        },
      };
    });

    const pageButtons = Array.from({ length: 2 }, (_, at) => {
      const button = el('button', {
        className: 'phone-place__page',
        text: String(at + 1),
        attrs: { type: 'button', 'aria-label': t('ui.phone_bar.page', { page: at + 1 }) },
      });
      pressable(button, () => {
        page = at;
        draw();
      });
      return button;
    });
    const pages = el(
      'div',
      {
        className: 'phone-place__pages',
        attrs: { role: 'group', 'aria-label': t('ui.phone_bar.pages') },
      },
      ...pageButtons,
    );
    const free = el('button', {
      className: 'button phone-place__free',
      text: t('ui.phone_bar.clear'),
      attrs: { type: 'button', 'data-testid': 'phone-place-clear' },
    });
    pressable(free, () => {
      clearing = !clearing;
      draw();
    });
    const sheet = el(
      'div',
      {
        className: 'phone-place__sheet',
        // The focus waits here: a finger needs no ring around the cross.
        attrs: { 'data-testid': 'phone-place', tabindex: '-1', 'data-autofocus': '' },
      },
      el(
        'header',
        { className: 'phone-place__head' },
        face,
        el('div', { className: 'phone-place__words' }, name, hint),
        cross,
      ),
      el(
        'div',
        { className: 'phone-place__body' },
        el('div', { className: 'phone-place__grid' }, ...places.map(({ button }) => button)),
        el('div', { className: 'phone-place__side' }, pages, free),
      ),
    );

    function draw(): void {
      if (!state) return;
      const { entries } = state;
      const models = actionBarModel(state);
      const at = lies(entries, entry);
      places.forEach((place, key) => {
        const slot = placeOf(page, key);
        place.write(models[slot], slot === at);
      });
      pages.hidden = pagesOf(entries.length) < 2;
      pageButtons.forEach((button, n) => setAttr(button, 'aria-pressed', String(n === page)));
      sheet.classList.toggle('is-clearing', clearing);
      setAttr(free, 'aria-pressed', String(clearing));
      const say = t(pickerHint(entries, entry, clearing));
      if (hint.textContent !== say) hint.textContent = say;
    }

    const giveUp = combat.addView({
      render(next) {
        const first = state === null;
        state = next;
        if (first) {
          page = firstPage(next.entries, entry);
          const [thing] = actionBarModel({ ...next, entries: [entry] });
          const art = thing && slotArt(thing, 'phone-place__art');
          if (art) face.append(art);
          name.textContent = thing ? t(thing.labelKey) : '';
        }
        draw();
      },
    });
    screen.append(layer);
    quiet();
    const guard = (event: Event) => {
      if (performance.now() >= quietUntil) return;
      event.stopPropagation();
      event.preventDefault();
    };
    layer.addEventListener('click', guard, true);
    overlays.open({
      content: sheet,
      label: t('ui.phone_bar.title'),
      onClose() {
        giveUp();
        layer.removeEventListener('click', guard, true);
        layer.remove();
      },
    });
  };

  return {
    get isOpen() {
      return overlays.depth > 0;
    },
    open,
    close: () => overlays.closeAll(),
  };
}
