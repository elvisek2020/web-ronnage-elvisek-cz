import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindWindowKeys, digitOf, stepFocus, type KeyUse } from './window-keys';
import { bindShort, metaLine, num } from './text';

/** The listener only asks nodes for `instanceof Element`, tag and containment. */
class FakeElement {
  tagName = 'BUTTON';
  type = '';
}

describe('keys of an open window', () => {
  const before = globalThis.Element;
  beforeEach(() => {
    globalThis.Element = FakeElement as unknown as typeof Element;
  });
  afterEach(() => {
    globalThis.Element = before;
  });

  function setup(use: KeyUse = 'used') {
    let listener: ((event: unknown) => void) | null = null;
    const inside = new FakeElement();
    const seen: string[] = [];
    let open = true;
    bindWindowKeys(
      {
        addEventListener: (_type: string, run: unknown) => (listener = run as typeof listener),
        removeEventListener: () => undefined,
      },
      {
        current: () =>
          open
            ? {
                element: { contains: (node: unknown) => node === inside } as HTMLElement,
                key: (event) => {
                  seen.push(event.key);
                  return use;
                },
              }
            : null,
      },
    );
    const press = (key: string, over: Record<string, unknown> = {}) => {
      const calls: string[] = [];
      listener?.({
        key,
        target: null,
        repeat: false,
        ctrlKey: false,
        altKey: false,
        metaKey: false,
        isComposing: false,
        preventDefault: () => calls.push('prevent'),
        stopImmediatePropagation: () => calls.push('stop'),
        ...over,
      });
      return calls;
    };
    return { press, seen, inside, close: () => (open = false) };
  }

  it('a used key reaches nobody else, a native one keeps its default action', () => {
    expect(setup('used').press('1')).toEqual(['prevent', 'stop']);
    expect(setup('native').press('Enter')).toEqual(['stop']);
    expect(setup('pass').press('w')).toEqual([]);
  });

  it('leaves Esc, shortcuts and a closed window alone', () => {
    const { press, seen, close } = setup();
    expect(press('Escape')).toEqual([]);
    expect(press('r', { metaKey: true })).toEqual([]);
    expect(press('ArrowUp', { altKey: true })).toEqual([]);
    close();
    expect(press('1')).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('never takes a key from the chat, but does from its own count field', () => {
    const { press, inside, seen } = setup();
    const chat = Object.assign(new FakeElement(), { tagName: 'INPUT', type: 'text' });
    expect(press('1', { target: chat })).toEqual([]);
    Object.assign(inside, { tagName: 'INPUT', type: 'text' });
    expect(press('1', { target: inside })).toEqual(['prevent', 'stop']);
    expect(seen).toEqual(['1']);
  });

  it('a held Enter trades once', () => {
    const { press, seen } = setup();
    press('Enter');
    expect(press('Enter', { repeat: true })).toEqual(['prevent', 'stop']);
    press('ArrowDown', { repeat: true });
    expect(seen).toEqual(['Enter', 'ArrowDown']);
  });

  it('reads numbers by the key, not by the layout', () => {
    expect(['Digit2', 'Numpad3', 'Digit0', 'KeyE', 'NumpadAdd'].map(digitOf)).toEqual([
      2,
      3,
      0,
      null,
      null,
    ]);
  });
});

describe('Tab through a window', () => {
  const before = globalThis.document;
  afterEach(() => {
    globalThis.document = before;
  });

  it('walks round every control and never stops at one that cannot take the focus', () => {
    const page = { activeElement: null as unknown };
    globalThis.document = page as unknown as Document;
    const control = (name: string, over: Record<string, unknown> = {}) => ({
      name,
      tabIndex: 0,
      offsetParent: {},
      disabled: false,
      matches(selector: string) {
        return selector === ':disabled' && (this as { disabled: boolean }).disabled;
      },
      focus() {
        if (!this.disabled) page.activeElement = this;
      },
      ...over,
    });
    const all = [
      control('row'),
      control('other row', { tabIndex: -1 }),
      control('less', { disabled: true }),
      control('count'),
      control('hidden', { offsetParent: null }),
      control('buy'),
    ];
    const root = { querySelectorAll: () => all } as unknown as HTMLElement;
    const walk = (back: boolean) =>
      Array.from({ length: 4 }, () => {
        stepFocus(root, back);
        return (page.activeElement as { name: string }).name;
      });
    expect(walk(false)).toEqual(['row', 'count', 'buy', 'row']);
    expect(walk(true)).toEqual(['buy', 'count', 'row', 'buy']);
  });
});

describe('texts of the windows', () => {
  it('binds one-letter words to the next one', () => {
    expect(bindShort('Kazajka z kančí kůže a v noci')).toBe(
      'Kazajka z\u00a0kančí kůže a\u00a0v\u00a0noci',
    );
    expect(bindShort('(k věži) „V boji“')).toBe('(k\u00a0věži) „V\u00a0boji“');
    expect(bindShort('dům u lesa')).toBe('dům u\u00a0lesa');
  });

  it('breaks a line of facts only after a dot (M6.3)', () => {
    expect(metaLine(['Běžný', 'Spotřební předmět', 'úroveň 10'])).toBe(
      'Běžný\u00a0· Spotřební\u00a0předmět\u00a0· úroveň\u00a010',
    );
  });

  it('writes big numbers with spaces', () => {
    expect(num(1_234_567).replace(/\s/gu, ' ')).toBe('1 234 567');
  });
});
