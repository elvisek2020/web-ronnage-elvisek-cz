import { beforeEach, expect, it } from 'vitest';
import { installFakeDocument, type FakeElement } from '../../admin/test-dom';
import { phoneCreateTabs } from './create-tabs';

beforeEach(() => installFakeDocument());

it('shows the class first, and the look with one tap', () => {
  const made = (tag: string) => document.createElement(tag);
  const [form, classes, look] = [made('form'), made('section'), made('section')];
  const strip = phoneCreateTabs(form, 'Nová postava', [
    { id: 'class', label: 'Povolání', panel: classes },
    { id: 'look', label: 'Vzhled', panel: look },
  ]) as unknown as FakeElement;
  const [first, second] = strip.children;
  const chosen = () => strip.children.map((tab) => tab.getAttribute('aria-selected'));

  expect(form.dataset.part).toBe('class');
  expect(chosen()).toEqual(['true', 'false']);
  expect(first?.getAttribute('aria-controls')).toBe(classes.id);
  second?.click();
  expect(form.dataset.part).toBe('look');
  expect(chosen()).toEqual(['false', 'true']);
  expect(second?.getAttribute('aria-controls')).toBe(look.id);
});
