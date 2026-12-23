/** M4.16: F and Space answer in the talk (`confirms`), once per press and never with the press that opened it. */
import type { NpcDialogueMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DialogueExtension, DialogueHost } from '../../npc/contracts';
import { FakeElement, installFakeDocument } from '../admin/test-dom';
import { createDialogueWindow } from './dialogue-window';

const message = (node: string): NpcDialogueMessage => ({
  npcId: 'npc.mayor',
  node,
  textKey: `npc_text.mayor.${node}`,
  options: [
    { id: 'ask', textKey: 'a', kind: 'goto' },
    { id: 'more', textKey: 'b', kind: 'goto' },
  ] as unknown as NpcDialogueMessage['options'],
});

describe('answering with the key that talks', () => {
  let nowMs = 0;
  beforeEach(() => {
    nowMs = 1000;
    installFakeDocument();
    vi.stubGlobal('HTMLOListElement', class {});
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
      },
    );
    Object.assign(FakeElement.prototype, {
      scrollIntoView() {},
      matches(this: FakeElement, selector: string) {
        const role = this.getAttribute('role');
        if (selector === '[role="radio"]') return role === 'radio';
        return this.tagName === 'BUTTON' && role !== 'option';
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const choose = vi.fn();
    const open = vi.fn<(row: string, host: DialogueHost) => void>();
    let host: DialogueHost | null = null;
    const extension = {
      rows: () => [],
      open,
      attach: (_npcId: string, given: DialogueHost) => {
        host = given;
        return () => {};
      },
    } as unknown as DialogueExtension;
    const window = createDialogueWindow({
      t: (key) => key,
      person: { id: 'npc.mayor', nameKey: 'n', role: 'keeper', roleKey: 'r' },
      extension,
      heard: new Set(),
      choose,
      close: vi.fn(),
      mayFocus: () => true,
      confirms: (code) => code === 'KeyF' || code === 'Space',
      now: () => nowMs,
    });
    const press = (code: string, repeat = false) =>
      window.key({ code, key: code === 'Space' ? ' ' : 'f', repeat } as KeyboardEvent);
    return { window, choose, press, host: () => host as DialogueHost };
  }

  it('takes the focused or the first answer, but not at once and not while held', () => {
    const { window, choose, press } = setup();
    window.show(message('first'), true);
    expect(press('KeyF')).toBe('used'); // the press that opened the talk
    nowMs += 300;
    expect(press('KeyF', true)).toBe('used');
    expect(choose).not.toHaveBeenCalled();
    press('KeyF');
    expect(choose.mock.calls).toEqual([['ask']]);
    window.show(message('second'), true); // the answer of the server: a new node
    press('Space');
    expect(choose).toHaveBeenCalledTimes(1);
    nowMs += 300;
    window.key({ code: 'ArrowDown', key: 'ArrowDown' } as KeyboardEvent);
    press('Space');
    expect(choose.mock.calls[1]).toEqual(['more']);
  });

  it('presses the gold button of a page, or the button that has the focus', () => {
    const { window, press, host } = setup();
    window.show(message('first'), true);
    const keys = vi.fn((event: KeyboardEvent) => event.key === 'Enter');
    const page = new FakeElement('div');
    const card = new FakeElement('button');
    card.setAttribute('role', 'radio');
    const back = new FakeElement('button');
    const clicked = vi.fn();
    back.addEventListener('click', clicked);
    page.append(card, back);
    host().openPage(page as unknown as HTMLElement, keys);
    nowMs += 300;
    card.focus(); // a chosen reward is only a choice
    press('KeyF');
    expect(keys.mock.lastCall?.[0].key).toBe('Enter');
    expect(clicked).not.toHaveBeenCalled();
    keys.mockClear();
    back.focus();
    press('Space');
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(keys.mock.calls.every(([event]) => event.key !== 'Enter')).toBe(true);
  });
});
