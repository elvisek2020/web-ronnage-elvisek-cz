import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindKeyboard, keyboardLift, type KeyboardPage } from './keyboard';
import type { TouchPage } from './page';

/** A field with its place on a page that is not pushed; `inside` = the boxes `closest` finds. */
class Field {
  type = 'text';
  readonly blur = vi.fn();
  readonly scrollIntoView = vi.fn();
  constructor(
    readonly inside: string,
    readonly bottom = 800,
  ) {}
  closest(selector: string) {
    return selector.split(', ').some((one) => this.inside.includes(one)) ? this : null;
  }
  getBoundingClientRect() {
    return { top: this.bottom - 40 - win.scrollY, bottom: this.bottom - win.scrollY };
  }
}

let win: { scrollY: number };

/** An iPad on its side, 1210 × 702. */
function setup() {
  const viewport = Object.assign(new EventTarget(), { height: 702, scale: 1 });
  const vars = new Map<string, string>();
  const classes = new Set<string>();
  const doc = Object.assign(new EventTarget(), {
    activeElement: null as Field | null,
    documentElement: {
      clientHeight: 702,
      style: { setProperty: (name: string, value: string) => void vars.set(name, value) },
      classList: {
        toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
      },
    },
  });
  const window = {
    visualViewport: viewport,
    scrollY: 0,
    scrollTo: vi.fn((_x: number, y: number) => void (window.scrollY = y)),
  };
  win = window;
  bindKeyboard({} as TouchPage, { document: doc, window } as unknown as KeyboardPage);
  return {
    vars,
    classes,
    window,
    viewport,
    focus: (on: Field | null) => (doc.activeElement = on),
    say: (type: string) => doc.dispatchEvent(new Event(type)),
    /** Safari lays something of this height over the page and pushes the page up. */
    covers(px: number, pushed = px) {
      viewport.height = 702 - px;
      window.scrollY = pushed;
      viewport.dispatchEvent(new Event('resize'));
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('HTMLElement', Field);
  vi.stubGlobal('HTMLInputElement', Field);
  vi.stubGlobal('HTMLTextAreaElement', class {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('says how high the keyboard is and keeps the page where it was', () => {
  const page = setup();
  page.focus(new Field('.chat, .hud__left', 260));
  page.covers(428);
  expect(page.vars.get('--kb')).toBe('428px');
  expect(page.classes.has('has-keyboard')).toBe(true);
  expect(page.window.scrollY).toBe(0);
  // Half of it: the own figure stands in the middle of what is left.
  expect(keyboardLift()).toBe(214);
  // Safari pushes once more while somebody writes.
  page.window.scrollY = 90;
  page.viewport.dispatchEvent(new Event('scroll'));
  expect(page.window.scrollY).toBe(0);
  page.focus(null);
  page.say('focusout');
  page.covers(0, 20);
  expect([page.vars.get('--kb'), page.classes.size, keyboardLift()]).toEqual(['0px', 0, 0]);
  expect(page.window.scrollY).toBe(0);
});

it('takes the small bar of the system and a height Safari has forgotten for no keyboard', () => {
  const page = setup();
  for (const px of [69, 150, 185]) {
    page.covers(px, 20);
    expect(page.classes.has('has-keyboard'), `${px} px`).toBe(false);
    expect(page.window.scrollY).toBe(0);
  }
});

it('takes a height that is left over from before the page was turned for no keyboard: nobody writes', () => {
  const page = setup();
  // Upright, 13″: the page is 1244 px high, Safari still says the 900 px of the page on its side.
  page.covers(344, 0);
  expect([page.vars.get('--kb'), page.classes.size, keyboardLift()]).toEqual([undefined, 0, 0]);
  // The keyboard of a field comes later, and stays one while a tap on a button takes the focus.
  page.focus(new Field('.chat, .hud__left', 260));
  page.covers(428);
  expect(page.vars.get('--kb')).toBe('428px');
  page.focus(null);
  page.say('focusout');
  vi.runAllTimers();
  expect(page.classes.has('has-keyboard')).toBe(true);
});

it('ends writing in the chat with the key that hides the keyboard, and nowhere else', () => {
  const page = setup();
  const [line, email] = [new Field('.chat, .hud__left', 260), new Field('.screen--center', 120)];
  page.focus(line);
  page.covers(428);
  expect(line.blur).not.toHaveBeenCalled();
  page.covers(69);
  expect(line.blur).toHaveBeenCalledTimes(1);
  page.focus(email);
  page.covers(428);
  page.covers(69);
  expect(email.blur).not.toHaveBeenCalled();
});

it('scrolls the box of a window to its field, also from field to field', () => {
  const page = setup();
  const [email, password] = [new Field('.screen--center', 120), new Field('.screen--center', 190)];
  page.focus(email);
  page.covers(428);
  expect(email.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  page.focus(password);
  page.say('focusin');
  vi.runAllTimers();
  expect(password.scrollIntoView).toHaveBeenCalled();
  expect(page.window.scrollY).toBe(0);
});

it('pushes the page only as far as a field needs that no box can move', () => {
  const page = setup();
  page.focus(new Field('', 600));
  page.covers(428);
  // 600 + 40 px under it - 274 px that are free.
  expect(page.window.scrollY).toBe(366);
  page.viewport.dispatchEvent(new Event('scroll'));
  expect(page.window.scrollY).toBe(366);
  // A tap on a button beside the field: the focus goes before the click is made, and nothing may move under the finger.
  page.focus(null);
  page.say('focusout');
  expect(page.window.scrollY).toBe(366);
  vi.runAllTimers();
  expect(page.window.scrollY).toBe(0);
});

it('keeps the buttons under a count of a shop or a chest in sight, as long as the field stays there too', () => {
  const page = setup();
  const count = new Field('.deal-paper', 600);
  const querySelector = vi.fn(() => new Field('', 690));
  page.focus(Object.assign(count, { querySelector }));
  page.covers(428);
  // 690 + 8 px under them - 274 px that are free.
  expect(page.window.scrollY).toBe(424);
  expect(querySelector).toHaveBeenCalledWith('.deal-actions');
  querySelector.mockReturnValue(new Field('', 900));
  page.viewport.dispatchEvent(new Event('scroll'));
  expect(page.window.scrollY).toBe(560);
});

it('the chat stays above the keyboard until a tap on one of its buttons is a click', () => {
  const page = setup();
  const line = new Field('.chat, .hud__left', 260);
  page.focus(line);
  page.say('focusin');
  page.covers(428);
  expect([...page.classes].sort()).toEqual(['has-keyboard', 'in-chat']);
  page.focus(null);
  page.say('focusout');
  expect(page.classes.has('in-chat')).toBe(true);
  // A tab of the chat takes the focus itself, still before its click.
  page.say('focusin');
  expect(page.classes.has('in-chat')).toBe(true);
  vi.runAllTimers();
  expect([...page.classes]).toEqual(['has-keyboard']);
  // A field in a window does not call the chat.
  page.focus(new Field('.screen--center', 120));
  page.say('focusin');
  vi.runAllTimers();
  expect(page.classes.has('in-chat')).toBe(false);
});

it('leaves a page alone that the system has zoomed', () => {
  const page = setup();
  page.viewport.scale = 1.5;
  page.covers(428, 100);
  expect(page.window.scrollTo).not.toHaveBeenCalled();
  expect(page.classes.size).toBe(0);
});

it('the sheet moves only what one writes into', () => {
  const css = readFileSync(new URL('./keyboard.css', import.meta.url), 'utf8');
  for (const selector of ['.in-chat .hud__left', ' .hud__overlays', ' .screen--center'])
    expect(css).toContain(`html.has-keyboard${selector}`);
  // It ends with the focus, before the click of the tap that took it.
  expect(css).not.toContain('.hud__left:focus-within');
  // Tabs 44, line 44, three lines of 20 with their padding; the first steps would leave one line of them.
  expect(css).toContain('flex: 0 0 min(var(--chat-h), 158px);');
  expect(css).toMatch(
    /in-chat \.hud__chat \.quest-tracker\[data-place='dock'\] \{\s*display: none;/,
  );
  expect(css).toMatch(
    /landscape\) \{\s*html\.has-keyboard\.in-chat \.hud__left > \.hud__tutorial \{\s*display: none;/,
  );
  for (const stays of ['.action-bar', '.hud__cluster', '#viewport', '.screen--world'])
    expect(css).not.toContain(stays);
});
