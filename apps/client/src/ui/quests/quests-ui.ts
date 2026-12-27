/**
 * M6.1 (docs/milestones/M6.1.md §9, docs/modules/client-quests.md): everything about quests of one world
 * visit but the 3D world: store, requests, dialogue pages, tracker, window „Úkoly“, completion moments,
 * progress toasts, Deník lines and sounds. The app hands in the server's messages, mounts the elements
 * and asks what is open.
 */
import type { ItemCatalog, NpcGuide, NpcRole, WorldGuide } from '@ronnage/content-schema';
import { chapterNameKey } from '@ronnage/content-schema';
import type {
  QuestCompletedMessage,
  QuestLogMessage,
  QuestRejectedMessage,
  QuestUpdateMessage,
} from '@ronnage/protocol';
import { objectiveState, runningMark } from '@ronnage/shared';
import type { JournalEntry } from '../../chat/journal';
import { ESCAPE_ORDER, type ClientFeaturePart } from '../../host/parts';
import type { MessageParams, Translate } from '../../i18n/translator';
import type { InventoryModel } from '../../inventory/inventory-model';
import type { InventorySend } from '../../inventory/inventory-net';
import type { MutationBudget } from '../../inventory/mutation-budget';
import type { NeededItems } from '../../npc/contracts';
import { isTextEntry } from '../../input/escape-key';
import { npcsOfZone } from '../../npc/npc-guide';
import type { AtlasThumbnailSource, QuestTarget } from '../../quests/contracts';
import { chapterAfter, chaptersOf } from '../../quests/journal-model';
import { MomentQueue } from '../../quests/moment-queue';
import { keepOwnQuestLog } from '../../quests/own-log';
import { questLine } from '../../quests/quest-journal-lines';
import { QuestNet } from '../../quests/quest-net';
import type { QuestLogStore } from '../../quests/quest-store';
import type { Buyer } from '../../shop/shop-model';
import { zoneGuideOf } from '../../world-guide';
import { leftInHud } from '../dom';
import { bindShort, bindWindowKeys, h, questMark, setVars } from '../ledger';
import type { AreaBannerView } from '../nav/area-banner-view';
import { createCompletionView, FINALES } from './completion';
import { createQuestDialogue, type QuestDialogue } from './dialogue-quests';
import type { SelfPose } from './quest-map';
import { createQuestTracker } from './tracker';
import { createQuestWindow, type QuestWindow } from './quest-window';

export type QuestSound = 'quest_accept' | 'quest_progress' | 'quest_complete' | 'quest_chapter';

export interface QuestsUiOptions {
  t: Translate;
  /** Layer the window stands in (`.hud__character-slot`). */
  slot: HTMLElement;
  /** Stands on the page of the finished story. */
  characterName: string;
  store: QuestLogStore;
  zoneId: () => string;
  items: ItemCatalog | null;
  npcs: NpcGuide | null;
  world: WorldGuide | null;
  model: InventoryModel;
  budget: MutationBudget;
  send: InventorySend;
  buyer: () => Buyer;
  self: () => SelfPose | null;
  cameraBearing: () => number;
  thumbnail: AtlasThumbnailSource;
  showOnMap: (target: QuestTarget) => void;
  gesture: (npcId: string) => void;
  openBag: () => void;
  notice: (i18nKey: string, params?: MessageParams) => void;
  journal: (entry: JournalEntry) => void;
  /** Row in the stack of the loot toasts. */
  toast: (key: string, content: readonly Node[], className: string) => void;
  sound: (sound: QuestSound | 'menu_open' | 'menu_close') => void;
  /** The world screen (gets `data-quest-moment`). */
  host: HTMLElement;
  /** Banner of a new area; it shares the lane with the completion moments. */
  areaBanner?: Pick<AreaBannerView, 'show' | 'hide'> | null;
  /** Drawing of a discovery (ui/travel); it shares the lane, too. */
  discoveryBanner?: { show(): void; hide(): void } | null;
  /** A banner stands over the character: the own name goes meanwhile. */
  laneBusy?: (busy: boolean) => void;
  /** The window opened or closed. */
  windowChanged: (open: boolean) => void;
  /** The keys belong to the window (nothing modal lies above it). */
  keysEnabled: () => boolean;
  /** Absent = always. A dead character has the question about the way back in front of it. */
  canOpen?: () => boolean;
  /** Tests: a fake target. */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  now?: () => number;
}

export interface QuestsUi {
  readonly store: QuestLogStore;
  /** For the dialogue and the trade window of M6. */
  readonly extension: QuestDialogue;
  readonly needed: NeededItems;
  readonly tracker: HTMLElement;
  readonly moments: HTMLElement;
  readonly isOpen: boolean;
  /** The window for the host (M4.20). */
  readonly part: ClientFeaturePart;
  /** Opens or closes the window; true = open now. */
  toggle(takeFocus: boolean): boolean;
  open(questId: string | null, takeFocus: boolean): void;
  close(): void;
  readonly readyCount: number;
  setKey(text: string | null): void;
  setLevel(level: number): void;
  /** `level_up` arrives just before the hand-in that brought it: the wreath names the level. */
  leveledUp(level: number): void;
  /** Runs once no wreath is shown (at once when there is none): a notice would lie under it. */
  afterMoment(run: () => void): void;
  /** The name of a new area (takes its turn in the lane). */
  announceArea(title: string, subtitle: string | null): void;
  /** A discovered place (takes its turn in the lane); the plain banner of the same place is dropped. */
  announceDiscovery(name: string): void;
  onLog(message: QuestLogMessage): void;
  onUpdate(message: QuestUpdateMessage): void;
  onCompleted(message: QuestCompletedMessage): void;
  onRejected(message: QuestRejectedMessage): void;
  /** A new room: nothing is known until its log comes. */
  roomChanged(): void;
  /** Every frame; works at most ten times a second. */
  tick(nowMs: number): void;
  destroy(): void;
}

const TICK_MS = 100;
/** Distances in the window. */
const SLOW_TICK_MS = 500;
const PROGRESS_SOUND_GAP_MS = 1_000;
/** `quest_completed` comes a moment after the messages of the level it brought. */
const BEFORE_MOMENT_MS = 250;
/** A `level_up` this old belongs to something else than the finished quest. */
const LEVEL_OF_QUEST_MS = 1_500;

export function createQuestsUi(options: QuestsUiOptions): QuestsUi {
  const { t, items } = options;
  const now = options.now ?? (() => performance.now());
  const { store } = options;
  const { words } = store;
  const forgetLog = keepOwnQuestLog(store);
  // After the row of the goal that made it ready.
  store.onReady = (questId) => queueMicrotask(() => ready(questId));
  const net = new QuestNet({
    send: options.send,
    budget: options.budget,
    settled: (outcome) => {
      dialogue.settled(outcome);
      view?.settled(outcome);
    },
    now,
  });
  const dialogue = createQuestDialogue({
    t,
    store,
    net,
    items,
    model: options.model,
    buyer: options.buyer,
    self: options.self,
    gesture: options.gesture,
    openBag: options.openBag,
    notice: options.notice,
  });
  const roleOf = (npcId: string): NpcRole =>
    npcsOfZone(options.npcs, options.zoneId()).find(({ id }) => id === npcId)?.role ?? 'keeper';

  // --- window ---------------------------------------------------------------------------------------

  let view: QuestWindow | null = null;

  function open(questId: string | null, takeFocus: boolean): void {
    if (!view) {
      if (options.canOpen?.() === false) return;
      view = createQuestWindow({
        t,
        characterName: options.characterName,
        store,
        net,
        items,
        areas: () => zoneGuideOf(options.world, options.zoneId()).areas,
        roleOf,
        self: options.self,
        thumbnail: options.thumbnail,
        showOnMap(target) {
          close();
          options.showOnMap(target);
        },
        notice: options.notice,
        close,
        now,
      });
      view.element.classList.add('is-entering');
      // After the entrance the pages have their own small one.
      setTimeout(() => view?.element.classList.remove('is-entering'), ENTER_MS);
      options.windowChanged(true);
      options.slot.append(view.element);
      options.sound('menu_open');
    }
    view.open(questId, takeFocus);
  }

  function close(): void {
    if (!view) return;
    const { activeElement } = document;
    const focused = activeElement instanceof HTMLElement && view.element.contains(activeElement);
    view.destroy();
    view = null;
    net.reset();
    if (focused) activeElement.blur();
    options.sound('menu_close');
    options.windowChanged(false);
  }

  const unbindKeys = bindWindowKeys(options.keyTarget ?? window, {
    current: () => (view && options.keysEnabled() ? view : null),
  });

  // --- moments --------------------------------------------------------------------------------------

  const completion = createCompletionView({ t, items });
  const completed = new Map<string, { message: QuestCompletedMessage; level: number | null }>();
  let held: (() => void)[] = [];
  const release = () => {
    if (options.host.hasAttribute('data-quest-moment')) return;
    for (const run of held.splice(0)) run();
  };
  let newLevel: { level: number; at: number } | null = null;
  const lane = new MomentQueue({
    show(moment) {
      if (moment.kind === 'area') {
        options.areaBanner?.show(moment.title, moment.subtitle);
        return;
      }
      options.laneBusy?.(true);
      if (moment.kind === 'discovery') {
        options.discoveryBanner?.show();
        return;
      }
      options.host.setAttribute('data-quest-moment', '');
      if (moment.kind === 'quest') {
        const done = completed.get(moment.questId);
        completed.delete(moment.questId);
        if (done) {
          completion.quest(done.message, words.name(moment.questId), moment.more, done.level);
        }
        options.sound('quest_complete');
      } else if (moment.kind === 'finale') {
        completion.finale(t(chapterNameKey(moment.chapterId)), FINALES[moment.questId]!);
        options.sound('quest_chapter');
      } else {
        const chapter = store.catalog?.chapters.find(({ id }) => id === moment.chapterId);
        completion.chapter(
          chapter?.order ?? 1,
          t(chapterNameKey(moment.chapterId)),
          afterChapter(moment.chapterId),
        );
        options.sound('quest_chapter');
      }
    },
    hide(moment) {
      if (moment.kind !== 'area') options.laneBusy?.(false);
      if (moment.kind === 'area') options.areaBanner?.hide();
      else if (moment.kind === 'discovery') options.discoveryBanner?.hide();
      else {
        completion.hide();
        options.host.removeAttribute('data-quest-moment');
        // The next moment of the lane starts in the same step.
        queueMicrotask(release);
      }
    },
    now,
  });

  /** „Pokračuje 2. kapitola: Devět kamenů“, with the level it waits for. */
  function afterChapter(chapterId: string): string | null {
    const next = chapterAfter(store, chapterId, t);
    if (!next) return t('ui.quests.story_end');
    const { number: n, name, level } = next.chapter;
    const text = t('ui.quests.chapter_next', { n, name });
    return next.waits ? `${text} · ${t('ui.quests.chapter_from', { level })}` : text;
  }

  // --- progress -------------------------------------------------------------------------------------

  let progressSoundMs = Number.NEGATIVE_INFINITY;
  const progressSound = () => {
    if (now() - progressSoundMs < PROGRESS_SOUND_GAP_MS) return;
    progressSoundMs = now();
    options.sound('quest_progress');
  };

  /** „Šedý vlk 4/6“ with its bar, one row per goal, updated in place. */
  function toastGoal(questId: string, goalId: string): void {
    const goal = store.goals(questId).find(({ id }) => id === goalId);
    if (!goal) return;
    const kind = store.task(questId)?.kind ?? 'side';
    const fill = h('i', '');
    const bar = h('span', 'goal__bar', {}, fill);
    setVars(bar, { '--v': goal.have / goal.need });
    const name = h('span', '', {}, bindShort(goal.text));
    if (goal.need > 1) {
      name.append(h('b', '', {}, t('ui.quests.count', { have: goal.have, need: goal.need })));
    }
    options.toast(
      `${questId}:${goalId}`,
      [questMark(goal.done ? 'done' : runningMark(kind, false), true), name, bar],
      'quest-toast',
    );
  }

  function ready(questId: string): void {
    const task = store.task(questId);
    if (!task) return;
    options.toast(
      `${questId}:ready`,
      [
        questMark('ready'),
        h('span', '', {}, t('ui.quests.ready_row', { name: words.person(task.turnIn) })),
      ],
      'quest-toast is-gold',
    );
    options.journal(questLine('ready', words.name(questId)));
    progressSound();
  }

  const tracker = createQuestTracker({
    t,
    store,
    self: options.self,
    cameraBearing: options.cameraBearing,
    open: (questId) => open(questId, !isTextEntry(document.activeElement)),
  });

  let tickedMs = Number.NEGATIVE_INFINITY;
  let slowMs = Number.NEGATIVE_INFINITY;

  return {
    store,
    extension: dialogue,
    needed: {
      questFor(itemId) {
        const questId = store.questNeeding(itemId);
        return questId === null ? null : words.name(questId);
      },
      pieces: (itemId) => store.piecesNeeded(itemId),
    },
    tracker: tracker.element,
    moments: completion.element,
    get isOpen() {
      return view !== null;
    },
    part: {
      windows: [
        {
          id: 'quests',
          group: 'large',
          isOpen: () => view !== null,
          close,
          left: () => leftInHud(view?.element),
          dims: true,
          hidesPlates: true,
          coversChat: 'always',
        },
      ],
      escape: [
        {
          order: ESCAPE_ORDER.question, // „Zahodit úkol?“
          active: () => view?.asking === true,
          run: () => view?.closeQuestion(),
        },
        { order: ESCAPE_ORDER.window, active: () => view !== null, run: close },
      ],
    },
    toggle(takeFocus) {
      if (view) close();
      else open(null, takeFocus);
      return view !== null;
    },
    open,
    close,
    get readyCount() {
      return store.readyCount;
    },
    setKey: (text) => tracker.setKey(text),
    setLevel: (level) => store.setLevel(level),
    afterMoment(run) {
      held.push(run);
      setTimeout(release, BEFORE_MOMENT_MS);
    },
    leveledUp(level) {
      newLevel = { level, at: now() };
    },
    announceArea: (title, subtitle) => lane.push({ kind: 'area', title, subtitle }),
    announceDiscovery: (name) => lane.push({ kind: 'discovery', name }),
    onLog(message) {
      store.applyLog(message);
      net.onLog(message);
    },
    onUpdate(message) {
      const { change, questId, entry } = message;
      const before = store.progress(questId);
      store.applyUpdate(message);
      if (change === 'accepted') {
        options.sound('quest_accept');
        options.journal(questLine('accept', words.name(questId)));
      } else if (change === 'abandoned') {
        options.journal(questLine('abandon', words.name(questId)));
      }
      if (entry) {
        // Every goal that moved, also of the stage this change closed.
        const moved = (store.task(questId)?.stages ?? []).flat().filter((objective) => {
          const after = objectiveState(objective, entry, () => 0).have;
          return (
            after > 0 &&
            after !== (before ? objectiveState(objective, before, () => 0).have : 0) &&
            objective.kind !== 'deliver'
          );
        });
        for (const { id } of moved) toastGoal(questId, id);
        if (moved.length > 0 && change !== 'accepted') progressSound();
      }
      net.onUpdate(message);
      dialogue.onUpdate(message, before);
    },
    onCompleted(message) {
      const { questId } = message;
      store.applyCompleted(message);
      net.onCompleted(message);
      dialogue.onCompleted(message);
      options.journal(questLine('complete', words.name(questId)));
      const level = newLevel && now() - newLevel.at < LEVEL_OF_QUEST_MS ? newLevel.level : null;
      newLevel = null;
      completed.set(questId, { message, level });
      lane.push({ kind: 'quest', questId, more: 0 });
      // The message comes once per hand-in, so the last quest of a chapter closes it once.
      const chapterId = store.task(questId)?.quest?.chapter;
      const chapter = chaptersOf(store, t).find(({ id }) => id === chapterId);
      // R2.4: whoever closed the chapter when it was shorter saw its end already, so its last quest shows something else.
      if (chapterId && Object.hasOwn(FINALES, questId))
        lane.push({ kind: 'finale', questId, chapterId });
      else if (chapter?.state === 'done') lane.push({ kind: 'chapter', chapterId: chapter.id });
    },
    onRejected(message) {
      if (net.onRejected(message)) return;
      options.notice(message.i18nKey, message.params);
    },
    roomChanged() {
      net.reset();
      close();
      store.close();
      held = [];
      lane.clear();
      completed.clear();
    },
    tick(nowMs) {
      if (nowMs - tickedMs < TICK_MS) return;
      tickedMs = nowMs;
      tracker.place(options.host);
      tracker.tick();
      if (nowMs - slowMs < SLOW_TICK_MS) return;
      slowMs = nowMs;
      view?.tick();
    },
    destroy() {
      net.reset();
      close();
      unbindKeys();
      held = [];
      lane.clear();
      tracker.destroy();
      completion.element.remove();
      forgetLog();
      store.destroy();
    },
  };
}

/** Longest entrance of the window (ledger.css). */
const ENTER_MS = 450;
