import { describe, expect, it, vi } from 'vitest';
import { bindEscapeKey, isPlainEscape, isTextEntry, type EscapeKeyLike } from './escape-key';
import { beginKeyCapture, isKeyCaptureActive } from './key-capture';

const ESC: EscapeKeyLike = {
  key: 'Escape',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
};

describe('isPlainEscape', () => {
  it('accepts Escape without modifiers', () => {
    expect(isPlainEscape(ESC)).toBe(true);
  });

  it('rejects other keys, modifiers and IME composition', () => {
    expect(isPlainEscape({ ...ESC, key: 'Tab' })).toBe(false);
    expect(isPlainEscape({ ...ESC, ctrlKey: true })).toBe(false);
    expect(isPlainEscape({ ...ESC, metaKey: true })).toBe(false);
    expect(isPlainEscape({ ...ESC, altKey: true })).toBe(false);
    expect(isPlainEscape({ ...ESC, isComposing: true })).toBe(false);
  });
});

it('R2.1: Esc works beside a held Shift, which shows the other page of the bar', () => {
  const beside = { ...ESC, shiftKey: true };
  expect(isPlainEscape(beside)).toBe(true);
});

describe('isTextEntry', () => {
  it('treats text-like inputs, textarea and contenteditable as text entry', () => {
    for (const type of ['text', 'email', 'password', 'search', 'number', 'url', 'tel', 'TEXT']) {
      expect(isTextEntry({ tagName: 'INPUT', type })).toBe(true);
    }
    expect(isTextEntry({ tagName: 'input', type: '' })).toBe(true);
    expect(isTextEntry({ tagName: 'INPUT' })).toBe(true);
    expect(isTextEntry({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntry({ tagName: 'DIV', isContentEditable: true })).toBe(true);
  });

  it('does not treat sliders, checkboxes, radios, buttons or other elements as text entry', () => {
    for (const type of ['range', 'checkbox', 'radio', 'button', 'submit', 'color']) {
      expect(isTextEntry({ tagName: 'INPUT', type })).toBe(false);
    }
    expect(isTextEntry({ tagName: 'BUTTON', type: 'button' })).toBe(false);
    expect(isTextEntry({ tagName: 'SELECT' })).toBe(false);
    expect(isTextEntry({ tagName: 'DIV', isContentEditable: false })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
    expect(isTextEntry(undefined)).toBe(false);
    expect(isTextEntry('INPUT')).toBe(false);
  });
});

/** Minimal EventTarget + keyboard event fakes (node has EventTarget, no KeyboardEvent). */
function fakeKey(init: Partial<EscapeKeyLike> & { repeat?: boolean; target?: unknown } = {}) {
  const event = new Event('keydown', { cancelable: true }) as Event & Record<string, unknown>;
  const fields = { ...ESC, repeat: false, ...init };
  for (const [name, value] of Object.entries(fields)) {
    if (name === 'target') continue;
    Object.defineProperty(event, name, { value });
  }
  return event;
}

describe('bindEscapeKey', () => {
  it('consumes the key when the handler acts, leaves it alone otherwise', () => {
    const target = new EventTarget();
    const results = [true, false];
    const handler = vi.fn(() => results.shift() ?? false);
    const later = vi.fn();
    const unbind = bindEscapeKey(handler, target);
    target.addEventListener('keydown', later);

    const handled = fakeKey();
    target.dispatchEvent(handled);
    expect(handled.defaultPrevented).toBe(true);
    expect(later).not.toHaveBeenCalled();

    const ignored = fakeKey();
    target.dispatchEvent(ignored);
    expect(ignored.defaultPrevented).toBe(false);
    expect(later).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ textEntry: false });

    unbind();
    target.dispatchEvent(fakeKey());
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('swallows auto-repeat of a handled press without calling the handler again', () => {
    const target = new EventTarget();
    const handler = vi.fn(() => true);
    bindEscapeKey(handler, target);
    target.dispatchEvent(fakeKey());
    const repeat = fakeKey({ repeat: true });
    target.dispatchEvent(repeat);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(repeat.defaultPrevented).toBe(true);
  });

  it('ignores other keys', () => {
    const target = new EventTarget();
    const handler = vi.fn(() => true);
    bindEscapeKey(handler, target);
    target.dispatchEvent(fakeKey({ key: 'Enter' }));
    target.dispatchEvent(fakeKey({ ctrlKey: true }));
    expect(handler).not.toHaveBeenCalled();
  });

  it('leaves Escape to an active key capture (rebinding, M4.5)', () => {
    const target = new EventTarget();
    const handler = vi.fn(() => true);
    bindEscapeKey(handler, target);
    const end = beginKeyCapture();
    expect(isKeyCaptureActive()).toBe(true);
    const during = fakeKey();
    target.dispatchEvent(during);
    expect(handler).not.toHaveBeenCalled();
    expect(during.defaultPrevented).toBe(false);
    end();
    end();
    expect(isKeyCaptureActive()).toBe(false);
    target.dispatchEvent(fakeKey());
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
