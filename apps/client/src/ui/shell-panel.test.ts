import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsRelease } from '../news/news-model';
import { byClass, byTag, find, findAll, FakeElement, installFakeDocument } from './admin/test-dom';
import { createNewsPanel } from './news-panel';
import type { OverlayHost } from './overlay';
import { openDeleteCharacterDialog } from './screens/delete-character-dialog';
import { scrollKeyTarget } from './shell-panel';

const release = (version: string): NewsRelease => ({
  version,
  date: '24. 12. 2026',
  title: version,
  lines: ['a', 'b'],
});

function newsPanel() {
  const close = vi.fn();
  const releases = ['20261224.1900', '20261224.1400', '20261224.1130'].map(release);
  const { element } = createNewsPanel({ t: (key) => key, releases, close });
  const root = element as unknown as FakeElement;
  const blocks = findAll(root, byTag('details')) as (FakeElement & { open: boolean })[];
  return {
    root,
    close,
    body: find(root, byClass('shell-panel__body')) as FakeElement & Record<string, number>,
    open: () => blocks.map((block) => block.open),
    press: (index: number) => findAll(root, byTag('summary'))[index]?.click(),
  };
}

describe('news panel', () => {
  beforeEach(() => {
    installFakeDocument();
    Object.assign(FakeElement.prototype, { scrollIntoView: () => undefined });
  });

  it('opens with the newest release, one is open at most, all may be closed', () => {
    const { open, press } = newsPanel();
    expect(open()).toEqual([true, false, false]);
    press(2);
    expect(open()).toEqual([false, false, true]);
    press(1);
    expect(open()).toEqual([false, true, false]);
    press(1);
    expect(open()).toEqual([false, false, false]);
  });

  it('ends with the header of the pressed release in view, also of one taller than the list', () => {
    const shown: string[] = [];
    Object.assign(FakeElement.prototype, {
      scrollIntoView(this: FakeElement) {
        shown.push(this.tagName);
      },
    });
    const { press } = newsPanel();
    press(1);
    press(1);
    expect(shown).toEqual(['DETAILS', 'SUMMARY', 'SUMMARY']);
  });

  it('keeps the title and the button outside the scrolling list', () => {
    const { root, body, close } = newsPanel();
    expect(root.children.map((part) => part.tagName)).toEqual(['H2', 'DIV', 'DIV']);
    expect(findAll(body, byTag('details'))).toHaveLength(3);
    expect(findAll(body, byTag('button'))).toHaveLength(0);
    find(root, byTag('button')).click();
    expect(close).toHaveBeenCalledOnce();
  });

  it('scrolls the list with the keys while the title or the button has the focus', () => {
    const { root, body } = newsPanel();
    Object.assign(body, { scrollTop: 0, scrollHeight: 1000, clientHeight: 400 });
    const press = (key: string, target: FakeElement) =>
      root.dispatch('keydown', { key, target } as never);
    press('ArrowDown', find(root, byTag('h2')));
    expect(body.scrollTop).toBe(40);
    press('End', find(root, byTag('button')));
    expect(body.scrollTop).toBe(600);
    // Space presses the button; inside the list the browser scrolls by itself.
    press('Home', find(root, byTag('summary')));
    press(' ', find(root, byTag('button')));
    expect(body.scrollTop).toBe(600);
  });
});

describe('delete character dialog', () => {
  it('scrolls the warning and the field, the message and the buttons stay below them', () => {
    installFakeDocument();
    let root = new FakeElement('div');
    const open: OverlayHost['open'] = ({ content }) => {
      root = content as unknown as FakeElement;
      return { element: content, closed: false, close: () => undefined };
    };
    openDeleteCharacterDialog({
      // A sentence with the name is the name alone: the fake document has no text nodes.
      t: (key, params) => String(params?.['name'] ?? key),
      overlays: { open, depth: 0, closeTop: () => false, closeAll: () => undefined },
      character: { name: 'Bora', level: 3 } as never,
      confirm: () => Promise.resolve(),
    });
    const body = find(root, byClass('shell-panel__body'));
    expect(findAll(body, byTag('input'))).toHaveLength(1);
    expect(findAll(body, byClass('delete-dialog__warning'))).toHaveLength(1);
    expect(findAll(body, byTag('button'))).toHaveLength(0);
    expect(findAll(body, byClass('delete-dialog__messages'))).toHaveLength(0);
    expect(findAll(find(root, byTag('form')), byTag('button'))).toHaveLength(2);
  });
});

describe('scrollKeyTarget', () => {
  const box = { scrollTop: 300, scrollHeight: 1000, clientHeight: 400 };

  it('goes by a line, a page or to the end and stays inside the box', () => {
    const keys = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' ', 'Home', 'End'];
    expect(keys.map((key) => scrollKeyTarget(key, box))).toEqual([260, 340, 0, 600, 600, 0, 600]);
    expect(scrollKeyTarget('End', { ...box, scrollHeight: 400 })).toBe(0);
    expect(scrollKeyTarget('Enter', box)).toBeNull();
  });
});
