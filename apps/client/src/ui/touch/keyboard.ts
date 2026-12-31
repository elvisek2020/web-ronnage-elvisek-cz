/**
 * The software keyboard (docs/modules/client-touch.md „Klávesnice“). Safari lays it over the page and then pushes the whole
 * page up, until the field is seen: the game is gone meanwhile. So its height goes to `--kb` and `html.has-keyboard`,
 * keyboard.css moves only what one writes into, and the page stays in its place.
 */
import { isWritingField } from '../../input/browser-gestures';
import { isPhoneMode } from '../../input/phone-mode';
import type { TouchPage } from './page';
import { BLIND_PX, createBlindNote } from './phone/blind-note';
import './keyboard.css';

/** Below this it is no keyboard: a small bar of the system (69 px), or a height Safari has forgotten (up to 185 px). */
export const LEAST_KEYBOARD_PX = 200;
/** The same on a phone, of the height of the page: on its side all of it is 310 to 440 px and a keyboard about 200. */
export const LEAST_KEYBOARD_SHARE = 0.3;
/**
 * What a keyboard leaves of a phone on its side, and how little that is, for the sheet (`html.kb-one-row`, `html.kb-field-only`): Safari on an iPhone 18 Pro Max
 * covers 288 px, so 42 px are left with a row of tabs and 92 px without it; the icon on the home screen keeps about 150 px.
 */
const ROOM_ROW_PX = 64;
const ROOM_TWO_ROWS_PX = 108;
/** What stays seen under a field when the page has to go up for it: the line of its rule or its error. */
const AIR_PX = 40;
/** The same under the buttons a count of a shop or a chest is written for: they stay seen with their field. */
const BUTTONS_AIR_PX = 8;
/** Boxes that end above the keyboard by themselves (keyboard.css); the first two scroll inside. */
const PLACED = '.hud__overlays, .screen--center, .hud__left';
/** The shop and the chest: on a phone their window goes up by `--kb-push` (phone-keyboard.css), the page never does. */
const WINDOWS = '.hud__character-slot';

export interface KeyboardPage {
  readonly document: Pick<Document, 'activeElement' | 'addEventListener'> & {
    readonly documentElement: Pick<HTMLElement, 'clientHeight' | 'classList' | 'style'>;
  };
  readonly window: Pick<Window, 'scrollTo' | 'scrollY'> & {
    readonly visualViewport: Pick<VisualViewport, 'height' | 'scale' | 'addEventListener'> | null;
  };
}

let keyboardPx = 0;

/** How far the picture of the world goes up (px), so that the own figure stands above the keyboard; 0 = there is none. */
export const keyboardLift = (): number => Math.round(keyboardPx / 2);

export function bindKeyboard(touch: TouchPage, page: KeyboardPage = globalThis): void {
  const { document: doc, window: win } = page;
  const { documentElement: root } = doc;
  const viewport = win.visualViewport;
  keyboardPx = 0;
  let pushed = 0;
  if (!viewport) return;
  const blindNote = isPhoneMode() ? createBlindNote(touch) : null;
  let wasBlind = false;

  /** The field that has the focus, null = nobody writes. */
  const field = (): HTMLElement | null =>
    isWritingField(doc.activeElement) ? (doc.activeElement as HTMLElement) : null;

  /** How far up the page has to be: 0, unless the field stands under the keyboard and in no box that scrolls. */
  const place = (): number => {
    const at = field();
    if (keyboardPx === 0 || !at) return 0;
    const placed = at.closest(PLACED) !== null;
    if (placed) at.scrollIntoView({ block: 'nearest' });
    if (isPhoneMode() && !at.closest(WINDOWS)) return 0;
    const { top, bottom } = at.getBoundingClientRect();
    const buttons = at.closest('.deal-paper')?.querySelector('.deal-actions') ?? null;
    const end = buttons ? buttons.getBoundingClientRect().bottom + BUTTONS_AIR_PX : bottom + AIR_PX;
    const up = win.scrollY + pushed;
    const [upper, lower] = [top + up, (placed ? bottom : end) + up];
    const free = root.clientHeight - keyboardPx;
    return Math.max(0, Math.round(Math.min(lower - free, upper)));
  };

  const arrange = () => {
    // Zoomed by the system or a trackpad: the height says nothing, and the page is where the player wants it.
    if (viewport.scale > 1.01) return;
    // Not `innerHeight`: it shrinks while the page is pushed.
    const covered = Math.round(root.clientHeight - viewport.height);
    // It comes up only for a field: without one it is the height of the page before the tablet was turned (344 px on a 13″).
    const least = isPhoneMode() ? root.clientHeight * LEAST_KEYBOARD_SHARE : LEAST_KEYBOARD_PX;
    const none = covered < least || (keyboardPx === 0 && !field());
    const next = none ? 0 : covered;
    if (next !== keyboardPx) {
      keyboardPx = next;
      root.style.setProperty('--kb', `${next}px`);
      root.classList.toggle('has-keyboard', next > 0);
      if (isPhoneMode()) {
        const left = root.clientHeight - next;
        root.classList.toggle('kb-one-row', next > 0 && left < ROOM_TWO_ROWS_PX);
        root.classList.toggle('kb-field-only', next > 0 && left < ROOM_ROW_PX);
        if (next > 0) {
          wasBlind = left < BLIND_PX;
          blindNote?.hide();
        } else if (wasBlind) {
          wasBlind = false;
          blindNote?.show();
        }
      }
      // Its own key hid the keyboard: the chat closes, else the next tap on a field that has the focus calls nothing.
      const at = field();
      if (next === 0 && at?.closest('.chat')) at.blur();
    }
    root.classList.toggle(
      'in-chat',
      keyboardPx > 0 && (field()?.closest('.hud__left') ?? null) !== null,
    );
    const up = place();
    if (isPhoneMode()) {
      pushed = up;
      root.style.setProperty('--kb-push', `${up}px`);
    }
    win.scrollTo(0, isPhoneMode() ? 0 : up);
  };

  viewport.addEventListener('resize', arrange);
  viewport.addEventListener('scroll', arrange);
  // A tap on a button moves the focus first and makes its click after that, in one task: whatever moved in between would
  // lose the click.
  const soon = () => void setTimeout(arrange);
  // From field to field the keyboard stays, and nothing else says so.
  doc.addEventListener('focusin', () => {
    if (keyboardPx > 0) soon();
  });
  doc.addEventListener('focusout', soon);
}

/** A phone lets go of the field when a form is sent: over the keyboard there is no room for what is wrong with it. */
export function endWriting(): void {
  if (isPhoneMode() && isWritingField(document.activeElement))
    (document.activeElement as HTMLElement).blur();
}
