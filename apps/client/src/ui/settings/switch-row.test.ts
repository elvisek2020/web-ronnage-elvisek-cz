/** The text of a setting is for reading: only the switch beside it changes something. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FakeElement } from '../admin/test-dom';
import { installFakeDocument } from '../admin/test-dom';
import { createRadioRow, createSwitchRow } from './switch-row';

describe('createSwitchRow', () => {
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
    vi.unstubAllGlobals();
  });

  it('is no label around the switch, but the text is its name', () => {
    installFakeDocument();
    const { element, input } = createSwitchRow('Vždy běžet', 'settings__toggle--mute');
    const row = element as unknown as FakeElement;
    expect(row.tagName.toLowerCase()).toBe('div');
    expect(row.className).toBe('settings__toggle settings__toggle--mute');
    const [box, text] = row.children;
    expect(box).toBe(input);
    expect(text?.tagName.toLowerCase()).toBe('span');
    expect(text?.textContent).toBe('Vždy běžet');
    expect(text?.getAttribute('id')).toBeTruthy();
    expect(box?.getAttribute('aria-labelledby')).toBe(text?.getAttribute('id'));
  });

  it('two rows never share a name', () => {
    installFakeDocument();
    const ids = [createSwitchRow('a'), createSwitchRow('b')].map(({ input }) =>
      input.getAttribute('aria-labelledby'),
    );
    expect(new Set(ids).size).toBe(2);
  });

  it('one of several works the same way', () => {
    installFakeDocument();
    const { element, input } = createRadioRow('Hned', 'mode', 'instant');
    expect((element as unknown as FakeElement).tagName.toLowerCase()).toBe('div');
    expect(['type', 'name', 'value'].map((key) => input.getAttribute(key))).toEqual([
      ...['radio', 'mode', 'instant'],
    ]);
  });
});
