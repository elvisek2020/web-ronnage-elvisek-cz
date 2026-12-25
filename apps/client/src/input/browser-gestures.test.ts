import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepPageStill } from './browser-gestures';

class Field extends EventTarget {
  isContentEditable = false;
  constructor(readonly type = '') {
    super();
  }
}
class Input extends Field {}
class TextArea extends Field {}

/** Options of every listener by type, and a page whose field has the focus. */
function setup(touchPoints = 5) {
  const bound: [string, unknown][] = [];
  const watched = (target: EventTarget) => {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type, listener, options) => {
      bound.push([type, options]);
      add(type, listener, options);
    };
    return target;
  };
  const focused: { activeElement: Element | null } = { activeElement: null };
  const doc = Object.assign(watched(new EventTarget()), focused);
  const visualViewport = Object.assign(watched(new EventTarget()), { scale: 1 });
  const scrollTo = vi.fn();
  keepPageStill({
    document: doc,
    window: { scrollTo, visualViewport },
    touchPoints,
  });
  return {
    bound,
    scrollTo,
    visualViewport,
    fingers(count: number, cancelable = true) {
      const event = Object.assign(new Event('touchmove', { cancelable }), {
        touches: { length: count },
      });
      doc.dispatchEvent(event);
      return event.defaultPrevented ? 'stopped' : 'free';
    },
    focus: (on: Field) => (doc.activeElement = on as unknown as Element),
    leave(from: Field, to: Field | null = null) {
      doc.activeElement = to as Element | null;
      const event = new Event('focusout');
      Object.defineProperties(event, { target: { value: from }, relatedTarget: { value: to } });
      doc.dispatchEvent(event);
    },
    resize: () => visualViewport.dispatchEvent(new Event('resize')),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('HTMLElement', Field);
  vi.stubGlobal('HTMLInputElement', Input);
  vi.stubGlobal('HTMLTextAreaElement', TextArea);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('two fingers', () => {
  it('never zoom the page, one finger scrolls a list as before', () => {
    const page = setup();
    expect(page.fingers(2)).toBe('stopped');
    expect(page.fingers(3)).toBe('stopped');
    expect(page.fingers(1)).toBe('free');
    // A list that already runs: nothing to cancel, and no warning in the console.
    expect(page.fingers(2, false)).toBe('free');
  });

  it('may bring a zoomed page back, a reload does not', () => {
    const page = setup();
    page.visualViewport.scale = 3.2;
    expect(page.fingers(2)).toBe('free');
    page.visualViewport.scale = 1;
    expect(page.fingers(2)).toBe('stopped');
  });

  it('the listener may cancel, and nobody listens to the gestures of Safari', () => {
    const { bound } = setup();
    expect(bound).toContainEqual(['touchmove', { capture: true, passive: false }]);
    expect(bound.filter(([type]) => type.startsWith('gesture'))).toEqual([]);
  });
});

describe('the page after writing', () => {
  it('goes back to its place when the field is left and again when the keyboard is gone', () => {
    const page = setup();
    const line = new Input('text');
    page.focus(line);
    // The keyboard comes: Safari moves the page so that the field is seen.
    page.resize();
    expect(page.scrollTo).not.toHaveBeenCalled();
    page.leave(line);
    // The tap on a button took the focus, its click comes after that: a page that moves now would lose it.
    expect(page.scrollTo).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(page.scrollTo).toHaveBeenCalledTimes(1);
    page.resize();
    expect(page.scrollTo).toHaveBeenCalledTimes(2);
    expect(page.scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it('stays where it is while the focus only goes to the next field', () => {
    const page = setup();
    page.leave(new Input('email'), new Input('password'));
    page.resize();
    page.leave(new Input('text'), new TextArea());
    vi.runAllTimers();
    expect(page.scrollTo).not.toHaveBeenCalled();
  });

  it('a field that was taken away says nothing, the keyboard does', () => {
    const page = setup();
    page.focus(new Field());
    page.resize();
    expect(page.scrollTo).toHaveBeenCalledTimes(1);
  });

  it('a switch or a slider is no writing', () => {
    const page = setup();
    page.leave(new Input('range'));
    vi.runAllTimers();
    expect(page.scrollTo).not.toHaveBeenCalled();
    page.leave(new TextArea(), new Input('checkbox'));
    vi.runAllTimers();
    page.resize();
    expect(page.scrollTo).toHaveBeenCalledTimes(2);
  });

  it('a page the system has zoomed keeps its place', () => {
    const page = setup();
    page.visualViewport.scale = 1.5;
    page.leave(new Input('text'));
    vi.runAllTimers();
    page.resize();
    expect(page.scrollTo).not.toHaveBeenCalled();
  });
});

it('a computer without a touch screen gets none of it', () => {
  expect(setup(0).bound).toEqual([]);
});

it('texts and the picture of the world cannot be selected with a finger, fields can; a mouse sees no rule', () => {
  const css = readFileSync(new URL('../ui/hud.css', import.meta.url), 'utf8');
  const rule = /@media \(pointer: coarse\) \{\n([^]*?)\n\}/.exec(css)?.[1] ?? '';
  const [page = '', fields = ''] = rule.split('input,');
  expect(page).toMatch(/body \{[^}]*-webkit-user-select: none;[^}]*-webkit-touch-callout: none;/);
  // The number of a sent message, too: it is there to be copied.
  expect(fields).toMatch(/textarea,\s+\.bug-report__sent \{[^}]*-webkit-user-select: text;/);
  expect(css.replace(rule, '')).not.toContain('user-select');
});
