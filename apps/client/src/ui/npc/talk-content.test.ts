/**
 * M4.20: the dialogue window with everybody of the real content (needs `pnpm content:build`). First every node: each
 * option and each quest stands on exactly one tab. Then random talks against a small server with a slow line: keys,
 * taps, answers that come late, changed quests, blows and lost rooms. Whatever happens, the window must not get stuck.
 */
import { existsSync, readFileSync } from 'node:fs';
import type { QuestEntry, QuestLogMessage } from '@ronnage/protocol';
import { seededRandom } from '@ronnage/shared';
import catalog from 'virtual:ronnage-quests';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTranslator } from '../../i18n/translator';
import { InventoryModel } from '../../inventory/inventory-model';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import { MutationBudget } from '../../inventory/mutation-budget';
import { NO_NEEDED_ITEMS, type DialogueRow } from '../../npc/contracts';
import { rowsOf, TALK_TABS, talkView, type TalkTab } from '../../npc/dialogue-model';
import { bakedNpcGuide } from '../../npc/npc-guide';
import { QuestNet } from '../../quests/quest-net';
import { QuestLogStore } from '../../quests/quest-store';
import { QuestWords } from '../../quests/quest-text';
import { QuestTracking } from '../../quests/quest-tracking';
import {
  closePage,
  dispatch,
  openPage,
  settle,
  type TraceElement,
} from '../../testing/fake-browser';
import { TEST_WORLD_GUIDE } from '../../world-guide';
import { createQuestDialogue } from '../quests/dialogue-quests';
import { createNpcWindows } from './npc-windows';

const FILE = new URL('../../../../../content/dist/content.bundle.json', import.meta.url);
interface Option {
  id: string;
  kind: 'goto' | 'shop' | 'chest' | 'end';
  node?: string;
  text_key: string;
}
interface Talk {
  start: { node: string }[];
  nodes: Record<string, { text_key: string; options: Option[] }>;
}
const bundle = existsSync(FILE)
  ? (JSON.parse(readFileSync(FILE, 'utf8')) as {
      dialogues: Record<string, Talk>;
      npcs: Record<string, { dialogue: string; shop?: string; chest?: boolean }>;
      i18n: { cs: Record<string, string> };
    })
  : null;
const talkOf = (npcId: string): Talk => bundle!.dialogues[bundle!.npcs[npcId]!.dialogue]!;
const messageOf = (npcId: string, node: string) => {
  const { text_key, options } = talkOf(npcId).nodes[node]!;
  return {
    ...{ npcId, node, textKey: text_key },
    options: options.map(({ id, kind, text_key: textKey }) => ({ id, kind, textKey })),
  };
};
const PEOPLE = Object.keys(bundle?.npcs ?? {});
const DAYS = ['2026-12-10', '2026-12-24', '2026-12-25'];
const LEVELS = [1, 4, 8, 12, 16, 20];
const TAB: Record<Option['kind'], TalkTab | null> = {
  goto: 'ask',
  shop: 'shop',
  chest: 'chest',
  end: null,
};

function player(classId: string, level: number) {
  const bag = new InventoryModel();
  bag.applyFull({ revision: 1, bagSlots: 40, currency: 100, items: [] });
  const t = createTranslator('cs', bundle!.i18n.cs);
  const store = new QuestLogStore({
    words: new QuestWords({
      ...{ t, items: TEST_ITEM_CATALOG, npcs: bakedNpcGuide(), world: TEST_WORLD_GUIDE },
      zoneId: () => 'zone.greenhollow',
    }),
    ...{ classId, bag, level, tracking: new QuestTracking(null, 'x') },
  });
  store.setCatalog(catalog);
  return { t, bag, store };
}
const logOf = (day: string, over: Partial<QuestLogMessage> = {}): QuestLogMessage => ({
  ...{ available: true, day, resetInS: 3600, acceptedToday: 0, active: [], done: [] },
  doneToday: [],
  ...over,
});
/** The quest with all its goals counted, or untouched. */
function entryOf(store: QuestLogStore, day: string, questId: string, full: boolean): QuestEntry {
  const { stages } = store.task(questId)!;
  return {
    questId,
    period: questId.startsWith('contract.') ? day : '',
    stage: full ? stages.length - 1 : 0,
    counts: full
      ? Object.fromEntries(
          stages.flat().map((goal) => [goal.id, 'count' in goal ? (goal.count ?? 1) : 1]),
        )
      : {},
  };
}

describe.skipIf(!bundle || !catalog)('everybody of the content', () => {
  afterEach(closePage);

  it('every node shows each of its options once, on its own tab', () => {
    for (const npcId of PEOPLE) {
      for (const [node, { options }] of Object.entries(talkOf(npcId).nodes)) {
        const view = talkView(messageOf(npcId, node), [], new Set());
        for (const tab of TALK_TABS) {
          const wanted = options.filter(({ kind }) => TAB[kind] === tab).map(({ id }) => id);
          expect([npcId, node, rowsOf(view[tab]).map(({ id }) => id)]).toEqual([
            ...[npcId, node, wanted],
          ]);
        }
        // The key 2 opens it at once.
        expect(rowsOf(view.shop).length).toBeLessThanOrEqual(1);
        expect(rowsOf(view.shop)).toHaveLength(bundle!.npcs[npcId]!.shop === undefined ? 0 : 1);
        // M6.5: and the key 4 the chests, at every keeper and in every node.
        expect(rowsOf(view.chest)).toHaveLength(bundle!.npcs[npcId]!.chest ? 1 : 0);
      }
    }
  });

  /** The tabs go back to the greeting without the server, so an answer must not take a row away. */
  it('an answer carries the options of the node it was asked in', () => {
    for (const npcId of PEOPLE) {
      const { nodes } = talkOf(npcId);
      for (const [node, { options }] of Object.entries(nodes)) {
        for (const { node: to } of options) {
          if (to !== undefined)
            expect([npcId, node, nodes[to]?.options]).toEqual([npcId, node, options]);
        }
      }
    }
  });

  it('eleven keep the chests, two of them have no shop (M6.5, P1)', () => {
    const keepers = PEOPLE.filter((npcId) => bundle!.npcs[npcId]!.chest);
    expect(keepers).toHaveLength(11);
    expect(keepers.filter((npcId) => bundle!.npcs[npcId]!.shop === undefined)).toEqual([
      'npc.captain_rostislav',
      'npc.tide_keeper_cenek',
    ]);
  });

  it('every quest of a person stands on „Úkoly“ once, in one of its four places', () => {
    let most = 0;
    for (const classId of ['class.warden', 'class.rune_mage']) {
      for (const level of LEVELS) {
        const { t, store, bag } = player(classId, level);
        const quests = createQuestDialogue({
          ...{ t, store, items: TEST_ITEM_CATALOG, model: bag, self: () => null },
          net: new QuestNet({
            ...{ send: () => true, budget: new MutationBudget(), settled: () => undefined },
          }),
          buyer: () => ({ classId, level, gold: 0, mainStat: 'patk' }),
          ...{ gesture() {}, openBag() {}, notice() {} },
        });
        const old = catalog!.quests.filter(({ min_level }) => min_level < level - 1);
        for (const day of DAYS) {
          for (const done of [[], old.map(({ id }) => id)]) {
            for (const full of [null, false, true]) {
              store.applyLog(logOf(day, { done }));
              if (full !== null) {
                const open = PEOPLE.flatMap((npcId) => quests.rows(npcId))
                  .filter(({ place }) => place === 'take')
                  .map(({ id }) => entryOf(store, day, id, full));
                store.applyLog(logOf(day, { done, active: open }));
              }
              for (const npcId of PEOPLE) {
                const rows: DialogueRow[] = quests.rows(npcId);
                const { sections, grey } = talkView({ npcId, options: [] }, rows, new Set()).quests;
                const shown = [...sections.flatMap((one) => one.rows), ...grey].map(({ id }) => id);
                expect(shown.toSorted()).toEqual(rows.map(({ id }) => id).toSorted());
                expect(new Set(shown).size).toBe(shown.length);
                // Nothing that runs can be taken, and nothing else be handed in.
                for (const { id, place } of rows) {
                  expect([id, store.progress(id) !== null]).toEqual([
                    ...[id, place === 'running' || place === 'hand_in'],
                  ]);
                }
                most = Math.max(most, shown.length);
              }
            }
          }
        }
      }
    }
    expect(most).toBeGreaterThan(5);
  });

  it.each([1, 2, 3, 4])('random talks never get stuck (%i)', async (seed) => {
    await randomTalks(seed, 1500);
  });
});

/** Options a tab opens at once. */
const DOORS = ['shop', 'chest'];

/** One player who presses anything against a server that answers 0–400 ms later. */
async function randomTalks(seed: number, steps: number): Promise<void> {
  const page = openPage({ now: new Date('2026-12-24T12:00:00Z') });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const random = seededRandom(seed);
  const roll = (n: number) => Math.floor(random() * n);
  const pick = <T>(from: readonly T[]): T => from[roll(from.length)]!;
  const slot = page.hud;
  const chat = document.createElement('textarea') as unknown as TraceElement;
  const world = document.createElement('div') as unknown as TraceElement;
  page.hud.parent!.append(chat, world);

  const day = DAYS[1]!;
  const { t, store, bag } = player(pick(['class.warden', 'class.rune_mage']), pick(LEVELS));
  const history: string[] = [];
  /** Answers of the server on their way, in order. */
  let line: { atMs: number; run: () => void }[] = [];
  let lastMs = 0;
  const later = (what: string, run: () => void) => {
    lastMs = Math.max(lastMs, performance.now() + roll(400));
    line.push({ atMs: lastMs, run: () => (history.push(`< ${what}`), run()) });
  };
  /** The conversation as the server knows it. */
  let session: { npcId: string; node: string } | null = null;
  let seq = 0;
  /** When something new last stood under the light or the finger. */
  let changedMs = 0;

  const tell = (npcId: string, node: string) =>
    later(`node ${npcId} ${node}`, () => controller.onDialogue(messageOf(npcId, node)));
  const send = (type: string, payload: unknown): boolean => {
    history.push(`> ${type} ${JSON.stringify(payload)}`);
    const body = payload as Record<string, string>;
    // Whatever takes, asks or trades needs a press on something that was there to be seen.
    if (type.startsWith('quest_') || (type === 'npc_choose' && !DOORS.includes(body.option!))) {
      expect(performance.now() - changedMs).toBeGreaterThanOrEqual(250);
    }
    if (type === 'npc_interact') {
      const npcId = body.npcId!;
      const { node } = pick(talkOf(npcId).start);
      session = { npcId, node };
      tell(npcId, node);
    } else if (type === 'npc_close') {
      if (session) {
        const { npcId } = session;
        later('closed', () => controller.onClosed({ npcId, reason: 'ended' }));
      }
      session = null;
    } else if (type === 'npc_choose') {
      const option =
        session && session.npcId === body.npcId && session.node === body.node
          ? talkOf(session.npcId).nodes[session.node]!.options.find(({ id }) => id === body.option)
          : undefined;
      const npcId = body.npcId!;
      if (!option || !session) {
        later('refused', () =>
          controller.onRejected({ npcId, reason: 'invalid', i18nKey: 'error.npc.invalid' }),
        );
      } else if (option.kind === 'shop') {
        const shopId = bundle!.npcs[npcId]!.shop!;
        later('shop', () =>
          controller.onShopOpen({ npcId, shopId, nameKey: shopId, offers: [], buyback: [] }),
        );
      } else if (option.kind === 'chest') {
        later('chests', () => void windows.showView('chest', npcId));
      } else {
        session = { ...session, node: option.node! };
        tell(session.npcId, session.node);
      }
    } else if (type === 'quest_accept') {
      const questId = body.questId!;
      const entry = entryOf(store, day, questId, roll(2) === 0);
      later('accepted', () => {
        const update = { change: 'accepted', questId, entry } as const;
        store.applyUpdate(update);
        net.onUpdate(update);
        quests.onUpdate(update, null);
      });
    } else if (type === 'quest_turn_in') {
      const questId = body.questId!;
      if (roll(4) === 0) {
        const no = { action: 'turn_in', questId, reason: 'busy', i18nKey: 'error.quest_busy' };
        later('hand-in refused', () => net.onRejected(no as never));
      } else {
        const next = catalog!.quests.find((one) =>
          one.requires?.quests?.some((id) => id === questId),
        );
        const done = { questId, period: '', xp: 1, sp: 1, currency: 0, items: [] };
        later('completed', () => {
          const message = { ...done, next: next?.id ?? null } as never;
          store.applyCompleted(message);
          net.onCompleted(message);
          quests.onCompleted(message);
        });
      }
    }
    return true;
  };

  const net = new QuestNet({
    ...{ send: send, budget: new MutationBudget() },
    settled: (outcome) => quests.settled(outcome),
  });
  const quests = createQuestDialogue({
    ...{ t, store, net, items: TEST_ITEM_CATALOG, model: bag, self: () => null },
    buyer: () => ({ classId: store.classId, level: 8, gold: 0, mainStat: 'patk' }),
    ...{ gesture() {}, openBag() {}, notice() {} },
  });
  const windows = createNpcWindows({
    ...{ t, guide: bakedNpcGuide(), catalog: TEST_ITEM_CATALOG, model: bag },
    slot: slot as never,
    inventory: { equip: () => true, busy: false },
    budget: new MutationBudget(),
    send: send,
    movement: { next: () => ++seq, commit() {}, expect() {} } as never,
    world: { layer: { setWalkingTo() {}, gesture() {} }, conversation() {} },
    talkBox: () => null,
    buyer: () => ({ classId: store.classId, level: 8, gold: 100, mainStat: 'patk' }),
    ...{ notice() {}, viewChanged() {}, began() {}, greeted() {}, ended() {} },
    sounds: { open() {}, close() {}, coins() {} },
    keysEnabled: () => true,
    confirms: (code) => code === 'KeyF' || code === 'Space',
    confirmKey: () => 'F',
    quests: () => ({ extension: quests, needed: NO_NEEDED_ITEMS }),
  });
  const { controller, part } = windows;
  /** M6.5: how often the chests stood there. */
  let chests = 0;
  windows.registerView({
    id: 'chest',
    mount(into) {
      chests++;
      const element = document.createElement('div');
      element.className = 'chest-window';
      into.append(element);
      return element;
    },
    unmount() {},
    key: () => 'pass',
    escape: () => false,
    focusBag() {},
  });

  const all = (selector: string) => slot.querySelectorAll(selector) as TraceElement[];
  /** What can be pressed by F or by a finger beside the tabs. */
  const faces = () =>
    JSON.stringify([
      slot.querySelector('.npc-dialogue')?.dataset.page,
      all('.dlg-tab').map((tab) => tab.getAttribute('aria-selected')),
      all('.rl-choice').map(({ dataset }) => dataset.row),
      all('.rl-ink-title, .dlg-text').map(({ textContent }) => textContent),
    ]);
  const press = (code: string, repeat = false) => {
    const key = { Space: ' ', Enter: 'Enter', Tab: 'Tab', Escape: 'Escape' }[code];
    const at = document.activeElement as unknown as TraceElement;
    const event = dispatch(at, 'keydown', {
      ...{ code, repeat, isComposing: false },
      key: key ?? code.replace(/^(?:Key|Digit)/u, ''),
    });
    if (event.defaultPrevented || repeat || !(code === 'Enter' || code === 'Space')) return;
    if (at.tagName === 'BUTTON') at.click();
  };
  /** The shop asks the layout for its columns; there is none here. */
  const inTalk = (codes: readonly string[]) => controller.view === 'dialogue' && press(pick(codes));
  const escape = () => {
    (part.escape ?? []).find((one) => one.active())?.run();
  };

  function check(): void {
    const dialogue = slot.querySelector('.npc-dialogue');
    expect([
      dialogue !== null,
      ...['shop', 'chest'].map((id) => all(`.${id}-window`).length),
    ]).toEqual([
      controller.view === 'dialogue',
      controller.view === 'shop' ? 1 : 0,
      controller.view === 'chest' ? 1 : 0,
    ]);
    if (!dialogue) return;
    const chosen = all('.dlg-tab').filter((tab) => tab.getAttribute('aria-selected') === 'true');
    expect(chosen).toHaveLength(1);
    expect(chosen[0]!.getAttribute('aria-disabled')).toBe('false');
    const tab = chosen[0]!.dataset.tab as TalkTab;
    const onPage = dialogue.dataset.page !== undefined;
    const rows = all('.rl-choice').map(({ dataset }) => dataset.row);
    if (onPage) expect([tab, rows]).toEqual(['quests', []]);
    else {
      const { npcId, node } = { npcId: controller.npcId!, node: dialogue.dataset.node! };
      const view = talkView(messageOf(npcId, node), quests.rows(npcId), controller.heard);
      expect(rows).toEqual(rowsOf(view[tab]).map(({ id }) => id));
      expect(all('.rl-choice').filter((row) => row.tabIndex === 0)).toHaveLength(
        rows.length > 0 ? 1 : 0,
      );
      // The words under a question are the answer to it.
      const [question] = all('.dlg-paper--say .rl-eyebrow');
      if (question) {
        const from = talkOf(npcId).nodes[node]!.options.find(
          (one) => one.node === node && t(one.text_key).length === question.textContent.length,
        );
        expect([history.slice(-12), from?.node]).toEqual([history.slice(-12), node]);
      }
    }
    // The keys are never lost: the focus is in the window, or where the player writes.
    const at = document.activeElement as unknown as TraceElement;
    expect(at === chat || at === world || (dialogue as TraceElement).contains(at)).toBe(true);
    const lit = all('.rl-choice').filter(({ classList }) => classList.contains('is-lit'));
    expect(lit.length).toBeLessThanOrEqual(1);
    if (at.classList.contains('rl-choice')) {
      expect([history.slice(-12), lit.map(({ dataset }) => dataset.row)]).toEqual([
        ...[history.slice(-12), [at.dataset.row]],
      ]);
    }
  }

  store.applyLog(logOf(day));
  const keepers = PEOPLE.filter((npcId) => bundle!.npcs[npcId]!.chest);
  const near = [pick(PEOPLE), pick(PEOPLE), pick(keepers)];
  const acts: [weight: number, run: () => void][] = [
    [6, () => controller.view === 'none' && (world.focus(), controller.talk(pick(near)))],
    [1, () => controller.talk(pick(near))],
    [8, () => press(pick(['Digit1', 'Digit2', 'Digit3', 'Digit4']))],
    [10, () => press(pick(['KeyF', 'Space', 'Enter']))],
    [3, () => press(pick(['KeyF', 'Enter', 'Digit3']), true)],
    [6, () => inTalk(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'])],
    [2, () => inTalk(['Tab'])],
    [6, () => void all('.dlg-tab, .rl-choice, .rl-btn, .pick-card').at(roll(9))?.click()],
    [1, () => escape()],
    [1, () => chat.focus()],
    [1, () => world.focus()],
    [2, () => store.setLevel(pick(LEVELS))],
    [1, () => bag.applyFull({ revision: ++seq, bagSlots: 40, currency: 5, items: [] })],
    [
      1,
      () => {
        const [entry] = PEOPLE.flatMap((npcId) => quests.rows(npcId))
          .filter(({ place }) => place === 'running')
          .map(({ id }) => entryOf(store, day, id, true));
        if (entry) store.applyUpdate({ change: 'progress', questId: entry.questId, entry });
      },
    ],
    [
      1,
      () => {
        const { npcId } = session ?? {};
        if (npcId === undefined) return;
        session = null;
        const reason = pick(['attacked', 'left', 'died'] as const);
        later(reason, () => controller.onClosed({ npcId, reason }));
      },
    ],
    [0.3, () => ((session = null), (line = []), part.selfReady?.())],
    [0.3, () => ((session = null), (line = []), part.died?.())],
    [0.3, () => ((session = null), (line = []), part.roomChanged?.(false))],
  ];
  const total = acts.reduce((sum, [weight]) => sum + weight, 0);

  for (let step = 0; step < steps; step++) {
    const before = faces();
    let left = random() * total;
    const index = acts.findIndex(([weight]) => (left -= weight) < 0);
    history.push(`act ${index}`);
    acts[index]?.[1]();
    await settle();
    if (faces() !== before) changedMs = performance.now();
    check();
    vi.advanceTimersByTime(roll(3) === 0 ? roll(700) : roll(120));
    for (const due of line.filter(({ atMs }) => atMs <= performance.now())) {
      const seen = faces();
      due.run();
      await settle();
      if (faces() !== seen) changedMs = performance.now();
      check();
    }
    line = line.filter(({ atMs }) => atMs > performance.now());
    page.frame();
  }
  expect(chests).toBeGreaterThan(0);
  // However the talk ended up, two steps back lead out of it.
  for (let step = 0; step < 4 && controller.view !== 'none'; step++) escape();
  expect(controller.view).toBe('none');
  expect(slot.querySelector('.npc-dialogue')).toBeNull();
  windows.destroy();
}
