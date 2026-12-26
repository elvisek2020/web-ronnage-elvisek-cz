/**
 * The two pages of the action bar in the HUD (R2.1, docs/modules/client-hud.md „Dvě stránky“): the switch `1 | 2` at the right
 * end of the bar, the dots of the page that is not shown, and how a place is called. Which page is shown decides
 * `skills/bar-pages.ts`.
 */
import type { Translate } from '../i18n/translator';
import { keyOfPlace, pageOfPlace, type PageTurn } from '../skills/bar-pages';
import { el } from './dom';
import type { DragLayer } from './drag';
import { hotbarPayload } from './hotbar-drag';
import './styles/hotbar-pages.css';

/** A drag that rests this long (ms) over the switch turns the page. */
export const CARRY_MS = 400;
/** The page a drag turned to stays this long (ms) after it, so that one sees what lies where. */
export const CARRIED_SHOWN_MS = 900;

/** What a dot says of a place: nothing lies there (no dot), it can be used now, not now, this is its moment. */
export type DotState = 'empty' | 'ready' | 'waits' | 'calls';

/** The parts of an `ActionSlotModel` a dot reads. */
export interface DotModel {
  readonly kind: string;
  readonly locked: boolean;
  readonly noMana: boolean;
  readonly disabled: boolean;
  readonly sweep: { readonly kind: string } | null;
  readonly calls?: boolean;
  readonly waits?: boolean;
  readonly item?: { readonly count: number };
}

export function dotState(model: DotModel): DotState {
  if (model.kind === 'empty') return 'empty';
  if (model.calls === true) return 'calls';
  const waits =
    model.locked ||
    model.noMana ||
    model.waits === true ||
    model.sweep?.kind === 'cooldown' ||
    model.item?.count === 0 ||
    (model.item !== undefined && model.disabled);
  return waits ? 'waits' : 'ready';
}

/** Texts of the keys, null = unbound. */
export interface BarKeys {
  readonly slots: readonly (string | null)[];
  readonly page: string | null;
}

/** „klávesa 6“, „Shift + 1“, or by number: „1. místo na druhé stránce“ (without a key, and for fingers). */
export function placeText(t: Translate, place: number, keys: BarKeys): string {
  const key = keys.slots[keyOfPlace(place)] ?? null;
  const second = pageOfPlace(place) > 0;
  const named = key !== null && (!second || keys.page !== null);
  return t('ui.skillbar.place', {
    page: second ? 'second' : 'first',
    how: named ? 'key' : 'number',
    place: keyOfPlace(place) + 1,
    key: key ?? '',
    page_key: keys.page ?? '',
  });
}

export interface PageSwitch {
  readonly element: HTMLButtonElement;
  render(page: number, tooltip: string, calls: boolean, fresh: boolean): void;
  /** A hand is on a place of the bar: the page a drag turned to stays under it. */
  touched(): void;
}

export interface PageSwitchOptions {
  t: Translate;
  drag?: DragLayer | undefined;
  turn: (page: number, how: PageTurn) => void;
}

/**
 * One button for both pages: a click turns the page. With a mouse the half that is lit keeps the page one sees (beside a
 * held Shift, too); for a finger the whole button is one place. Something carried from the bag, the book or the bar turns the page when it rests here.
 */
export function createPageSwitch({ t, drag, turn }: PageSwitchOptions): PageSwitch {
  const half = (page: number) =>
    el('span', {
      className: 'bar-page__half',
      text: String(page + 1),
      attrs: { 'aria-hidden': 'true', 'data-page': String(page) },
    });
  const element = el(
    'button',
    {
      className: 'bar-page',
      attrs: {
        type: 'button',
        'aria-label': t('ui.skillbar.second_page'),
        'data-testid': 'bar-page',
        'data-hud-solid': '',
      },
    },
    half(0),
    half(1),
  );
  let shown = 0;
  let resting: ReturnType<typeof setTimeout> | null = null;
  let back: ReturnType<typeof setTimeout> | null = null;
  let carried = false;
  const stop = (timer: ReturnType<typeof setTimeout> | null) => {
    if (timer !== null) clearTimeout(timer);
    return null;
  };
  const other = () => 1 - shown;
  const comeBack = () => {
    back = stop(back);
    back = setTimeout(() => {
      back = null;
      // The next thing is carried already: the page waits for the end of that.
      if (drag?.current) carried = true;
      else turn(shown, 'drop');
    }, CARRIED_SHOWN_MS);
  };

  // Neither Space nor Enter may press it again after a click.
  element.addEventListener('mousedown', (event) => event.preventDefault());
  // A `click` of Safari says „mouse“ of a finger as well (measured in the simulator), its press does not.
  let mouse = false;
  element.addEventListener('pointerdown', (event) => {
    mouse = event.pointerType === 'mouse';
  });
  element.addEventListener('click', (event) => {
    const on = (event.target as HTMLElement).dataset.page;
    back = stop(back);
    carried = false;
    turn(mouse && on === String(shown) ? shown : other(), 'keep');
  });

  drag?.target(element, {
    accepts: (payload) => hotbarPayload(payload) !== null,
    over(on) {
      element.classList.toggle('bar-page--rest', on);
      resting = stop(resting);
      if (!on) return;
      resting = setTimeout(() => {
        resting = null;
        element.classList.remove('bar-page--rest');
        back = stop(back);
        carried = true;
        turn(other(), 'carry');
      }, CARRY_MS);
    },
    // Let go on the switch itself: everything stays where it was.
    drop: () => {},
    ended() {
      resting = stop(resting);
      if (!carried) return;
      carried = false;
      comeBack();
    },
  });

  return {
    element,
    touched() {
      if (back !== null) comeBack();
    },
    render(page, tooltip, calls, fresh) {
      shown = page;
      if (element.title !== tooltip) element.title = tooltip;
      element.setAttribute('aria-pressed', String(page === 1));
      element.dataset.shown = String(page + 1);
      element.classList.toggle('bar-page--calls', calls);
      element.classList.toggle('bar-page--fresh', fresh);
    },
  };
}
