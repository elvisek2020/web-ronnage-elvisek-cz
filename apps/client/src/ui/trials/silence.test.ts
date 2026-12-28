import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installFakeDocument } from '../admin/test-dom';
import { createSilenceScreen, OPENS_MS, WORD_MS } from './silence';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  installFakeDocument();
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { document?: unknown }).document;
});

it('closes, stands, breaks and opens; a word goes by itself or stays until the next', () => {
  const screen = createSilenceScreen((key) => key);
  const [frame, word] = [...(screen.element.children as Iterable<HTMLElement>)] as [
    HTMLElement,
    HTMLElement,
  ];
  const is = () =>
    ['is-closes', 'is-listens', 'is-loud', 'is-opens'].filter((name) =>
      frame.classList.contains(name),
    );
  expect([frame.hidden, word.hidden]).toEqual([true, true]);
  screen.say('hands', { keep: true });
  screen.show('closes', 1900, 1500);
  expect([frame.hidden, is()]).toEqual([false, ['is-closes']]);
  screen.show('listens', 2600, 2600);
  screen.show('loud', 2600, 1200);
  expect(is()).toEqual(['is-loud']);
  screen.update(performance.now() + 60_000);
  expect(word.hidden).toBe(false);
  screen.open();
  expect(is()).toEqual(['is-opens']);
  screen.say('noise', { loud: true });
  screen.update(performance.now() + OPENS_MS);
  expect([frame.hidden, word.hidden, word.textContent]).toEqual([true, false, 'noise']);
  screen.update(performance.now() + WORD_MS);
  expect(word.hidden).toBe(true);
  // The end of a fight takes it away at once.
  screen.show('closes', 2000, 2000);
  screen.open(true);
  expect(frame.hidden).toBe(true);
});
