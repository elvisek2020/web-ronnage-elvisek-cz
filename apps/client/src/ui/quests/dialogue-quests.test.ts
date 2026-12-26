/**
 * M6.1: the pages of the dialogue against lost, late and missed answers (order of the messages after a
 * lost answer: docs/modules/client-quests.md). Fake document, a host like the one of the window.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type { QuestCompletedMessage } from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryModel } from '../../inventory/inventory-model';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { MutationBudget } from '../../inventory/mutation-budget';
import type { DialogueHost } from '../../npc/contracts';
import { CLOSED, entry, logOf, spell, testStore } from '../../quests/quest-fixture';
import { QUEST_TIMEOUT_MS, QuestNet } from '../../quests/quest-net';
import { byClass, FakeElement, find, findAll, installFakeDocument } from '../admin/test-dom';
import { createQuestDialogue, type QuestDialogue } from './dialogue-quests';

const completed = (questId: string, over: Partial<QuestCompletedMessage> = {}) => ({
  questId,
  period: '',
  xp: 50,
  sp: 4,
  currency: 0,
  items: [],
  next: null,
  ...over,
});

function setup(npcId: string, items: ItemCatalog | null = null) {
  const { store } = testStore();
  const body = new FakeElement('body');
  const frame = new FakeElement('div');
  body.append(frame);
  let keys: ((event: KeyboardEvent) => boolean) | null = null;
  const said: (string | undefined)[] = [];
  const greet = (say?: string) => {
    keys = null;
    said.push(say);
    frame.replaceChildren(new FakeElement('ol'));
  };
  let writing = false;
  const host: DialogueHost = {
    openPage(element, handler) {
      keys = handler;
      frame.replaceChildren(element as unknown as FakeElement);
    },
    closePage: greet,
    refresh: () => {},
    leave: vi.fn(),
    confirmKey: () => 'F',
    focus: (element) => {
      if (!writing) element?.focus();
    },
  };
  const sent: string[] = [];
  const notice = vi.fn();
  const net = new QuestNet({
    send: (type, payload) => {
      sent.push(`${type} ${(payload as { questId: string }).questId}`);
      return true;
    },
    budget: new MutationBudget(),
    settled: (outcome) => dialogue.settled(outcome),
  });
  const dialogue: QuestDialogue = createQuestDialogue({
    t: spell,
    store,
    net,
    items,
    model: new InventoryModel(),
    buyer: () => ({ classId: 'class.warden', level: 3, gold: 0 }) as never,
    self: () => null,
    gesture: vi.fn(),
    openBag: vi.fn(),
    notice,
  });
  dialogue.attach(npcId, host);
  const text = (name: string) => findAll(frame, byClass(name)).map((node) => node.textContent);
  return {
    store,
    net,
    dialogue,
    host,
    sent,
    said,
    notice,
    greet,
    text,
    write: (on: boolean) => (writing = on),
    title: () => text('rl-ink-title')[0] ?? null,
    reason: () => text('dlg-actions__reason')[0] ?? null,
    pressGold: () => find(frame, byClass('rl-btn--primary')).click(),
    goldKey: () => find(find(frame, byClass('rl-btn--primary')), byClass('rl-key')).textContent,
    key: (code: string) => keys?.({ code, key: code, repeat: false } as KeyboardEvent),
    /** Like `quests-ui`: the store first, then the request, then the page. */
    complete(message: QuestCompletedMessage) {
      store.applyCompleted(message);
      net.onCompleted(message);
      dialogue.onCompleted(message);
    },
  };
}
const refusal = (reason: 'failed' | 'busy' | 'bag_full', questId: string) => ({
  action: 'turn_in' as const,
  questId,
  reason,
  i18nKey: `error.quest_${reason}`,
});
const settle = () => vi.advanceTimersByTimeAsync(1);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('HTMLOListElement', class {});
  installFakeDocument();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as { document?: unknown }).document;
});

describe('quest pages and answers that got lost', () => {
  const READY = logOf({ active: [entry('quest.hello', { counts: { a: 1 } })] });

  it('leaves the hand-in once the open log says the quest is finished', async () => {
    const page = setup('npc.guard');
    page.store.applyLog(READY);
    page.dialogue.open('quest.hello', page.host);
    page.pressGold();
    expect(page.sent).toEqual(['quest_turn_in quest.hello']);
    page.net.onRejected(refusal('failed', 'quest.hello'));
    await settle();
    expect(page.title()).toBe('quest.hello.name');
    expect(page.reason()).toBe('error.quest_failed');
    page.store.applyLog(CLOSED);
    await settle();
    expect(page.title()).toBe('quest.hello.name');
    page.store.applyLog(logOf({ done: ['quest.hello'] }));
    await settle();
    expect(page.title()).toBeNull();
    page.complete(completed('quest.hello', { next: 'quest.wolves' }));
    await settle();
    expect(page.said).toHaveLength(1);
  });

  it('the gold button of every page carries the key the player talks with, not `Enter`', async () => {
    const page = setup('npc.guard');
    page.store.applyLog(READY);
    page.dialogue.open('quest.hello', page.host);
    expect(page.goldKey()).toBe('F');
    page.pressGold();
    page.complete(completed('quest.hello', { next: 'quest.wolves' }));
    await settle();
    expect([page.title(), page.goldKey()]).toEqual(['quest.wolves.name', 'F']);
  });

  it('a completion after the timeout goes on to the next quest of the same person', async () => {
    const page = setup('npc.guard');
    page.store.applyLog(READY);
    page.dialogue.open('quest.hello', page.host);
    page.pressGold();
    await vi.advanceTimersByTimeAsync(QUEST_TIMEOUT_MS + 1);
    expect(page.reason()).toBe('error.quest_failed');
    page.complete(completed('quest.hello', { next: 'quest.wolves' }));
    await settle();
    expect(page.title()).toBe('quest.wolves.name');
    expect(page.said).toEqual([]);
  });

  it('M4.17: a contract ends at the list, also with a chapter of the same person to take', async () => {
    const page = setup('npc.reeve');
    page.store.applyLog(logOf({ active: [entry('contract.wolves', { counts: { a: 2 } })] }));
    page.dialogue.open('contract.wolves', page.host);
    page.pressGold();
    page.complete(completed('contract.wolves', { next: 'quest.hello' }));
    await settle();
    expect(page.title()).toBeNull();
    expect(page.said).toHaveLength(1);
    expect(page.dialogue.rows('npc.reeve').map(({ id, group }) => [id, group])).toContainEqual([
      'quest.hello',
      'story',
    ]);
  });

  it('M4.17: a side quest ends at the list, also with a next one of the same person', async () => {
    const page = setup('npc.herbalist');
    page.store.applyLog(logOf({ active: [entry('quest.later', { counts: { a: 1 } })] }));
    page.dialogue.open('quest.later', page.host);
    page.pressGold();
    page.complete(completed('quest.later', { next: 'quest.caps' }));
    await settle();
    expect(page.title()).toBeNull();
    expect(page.said).toHaveLength(1);
    expect(page.dialogue.rows('npc.herbalist')).toMatchObject([
      { id: 'quest.caps', group: 'side' },
    ]);
  });

  it('leaves the offer of a quest that was accepted after the timeout', async () => {
    const page = setup('npc.reeve');
    page.store.applyLog(logOf());
    page.dialogue.open('quest.hello', page.host);
    page.pressGold();
    await vi.advanceTimersByTimeAsync(QUEST_TIMEOUT_MS + 1);
    expect(page.reason()).toBe('error.quest_unavailable');
    page.store.applyUpdate({
      change: 'accepted',
      questId: 'quest.hello',
      entry: entry('quest.hello'),
    });
    await settle();
    // The person has contracts, but nothing else of the story: where to go now.
    expect(page.title()).toBeNull();
    expect(page.text('rl-eyebrow')[0]).toContain('ui.quests.taken');
  });
});

describe('what comes before the greeting', () => {
  it('is the goal „talk to“ that waits for this very person, once', () => {
    const { store, dialogue } = setup('npc.herbalist');
    const asked = () => ['npc.herbalist', 'npc.reeve'].map((id) => dialogue.speaksFirst(id));
    expect(asked()).toEqual([false, false]);
    store.applyLog(logOf({ active: [entry('quest.hello', { counts: {} })] }));
    // Without words of its own the goal opens no page, so the greeting is read at once.
    expect(asked()).toEqual([false, false]);
    vi.spyOn(store.words, 'optional').mockImplementation((key) =>
      /\.say\./.test(key) ? '…' : null,
    );
    expect(asked()).toEqual([true, false]);
    store.applyLog(logOf({ active: [entry('quest.hello', { counts: { a: 1 } })] }));
    expect(asked()).toEqual([false, false]);
  });
});

describe('quest pages left during a request', () => {
  it('says the refusal elsewhere, and that another request still runs', () => {
    const page = setup('npc.guard');
    page.store.applyLog(logOf({ active: [entry('quest.hello', { counts: { a: 1 } })] }));
    page.dialogue.open('quest.hello', page.host);
    page.pressGold();
    page.greet();
    page.dialogue.open('quest.hello', page.host);
    page.pressGold();
    expect(page.sent).toHaveLength(1);
    expect(page.reason()).toBe('error.quest_busy');
    page.greet();
    page.net.onRejected(refusal('bag_full', 'quest.hello'));
    expect(page.notice).toHaveBeenCalledExactlyOnceWith('error.quest_bag_full', undefined);
  });
});

it('the arrows walk the pieces of a reward, the focus goes along (M4.20: 1–3 are the tabs)', () => {
  const page = setup('npc.guard', TEST_ITEM_CATALOG);
  const ready = entry('quest.wolves', { stage: 1, counts: { a: 1, b: 3, c: 2 } });
  page.store.applyLog(logOf({ active: [ready], done: ['quest.hello'] }));
  Object.assign(FakeElement.prototype, { scrollIntoView() {} });
  page.dialogue.open('quest.wolves', page.host);
  const walk = ['ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowUp'].map((code) => {
    expect(page.key(code)).toBe(true);
    const card = document.activeElement as HTMLElement | null;
    expect(card?.getAttribute('aria-checked')).toBe('true');
    return card?.dataset.id;
  });
  const [club, cap] = ['item.test_club', 'item.test_cap'];
  expect(walk).toEqual([club, cap, club, cap, club]);
  expect(page.key('Digit2')).toBe(false);
  delete (FakeElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

it('a page never takes the focus from a text the player is writing', () => {
  const page = setup('npc.guard');
  page.store.applyLog(logOf({ active: [entry('quest.hello', { counts: { a: 1 } })] }));
  page.write(true);
  page.dialogue.open('quest.hello', page.host);
  expect(document.activeElement).toBeNull();
  page.write(false);
  page.dialogue.open('quest.hello', page.host);
  expect(document.activeElement).not.toBeNull();
});
