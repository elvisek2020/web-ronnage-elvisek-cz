/**
 * M6.1 (docs/milestones/M6-UI.md §8, M6.1.md §9.2, docs/modules/client-quests.md): the quests in the
 * dialogue window as a `DialogueExtension` of M6: the rows of the tab „Úkoly“ (M4.20; story, side quests and
 * contracts), and three pages right of the tabs: offer, hand-in (with the choice of a reward) and what a
 * person says about a quest just taken or when a „talk“ goal is done, with the next step under it. Every
 * click waits for the server's answer; nothing is shown in advance. An open page also follows the store:
 * when the answer got lost or came late, the offer of a running and the hand-in of a finished quest go
 * away by themselves.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import { questSayKey } from '@ronnage/content-schema';
import type { QuestCompletedMessage, QuestUpdateMessage } from '@ronnage/protocol';
import { runningMark, type QuestProgress, type QuestTask } from '@ronnage/shared';
import type { MessageParams, Translate } from '../../i18n/translator';
import { keyText } from '../../input/keymap';
import type { InventoryModel } from '../../inventory/inventory-model';
import { catalogItem } from '../../inventory/item-catalog';
import type { DialogueExtension, DialogueHost, DialogueRow } from '../../npc/contracts';
import { PLACE, questRows, type QuestRow } from '../../quests/dialogue-rows';
import type { QuestNet, QuestOutcome, QuestRequest } from '../../quests/quest-net';
import { HAND_IN, type QuestLogStore } from '../../quests/quest-store';
import { rewardViewOf } from '../../quests/reward-view';
import { compareWithWorn, isTooHigh, wornFor, type Buyer } from '../../shop/shop-model';
import {
  bindShort,
  focusOn,
  h,
  keyCap,
  lineIcon,
  paper,
  pressesButton,
  primaryButton,
  questMark,
  scrollFade,
  setKids,
  setRarity,
  setText,
  setVars,
  textButton,
} from '../ledger';
import { rarityColor } from '../../inventory/loot-model';
import { comparisonChip } from '../shop/goods-column';
import { aboutItem, itemName, rewardList, rewardSlot } from './parts';
import { wayText, type SelfPose } from './quest-map';
import './quest-page.css';

export interface QuestDialogueOptions {
  t: Translate;
  store: QuestLogStore;
  net: QuestNet;
  items: ItemCatalog | null;
  model: Pick<InventoryModel, 'at'>;
  buyer: () => Buyer;
  self: () => SelfPose | null;
  /** The person nods. */
  gesture: (npcId: string) => void;
  /** „Otevřít batoh“ after `bag_full`: the talk ends, the character window opens at the bag. */
  openBag: () => void;
  /** Says a refusal whose page is not on screen any more. */
  notice: (i18nKey: string, params?: MessageParams) => void;
}

export interface QuestDialogue extends DialogueExtension {
  attach(npcId: string, host: DialogueHost): () => void;
  speaksFirst(npcId: string): boolean;
  /** After the store took the change; `before` = the progress it replaced. */
  onUpdate(message: QuestUpdateMessage, before: QuestProgress | null): void;
  /** After the store took it: the completion of the open hand-in page, asked for or not. */
  onCompleted(message: QuestCompletedMessage): void;
  /** The answer to a request of this window. */
  settled(outcome: QuestOutcome): void;
}

type Refusal = Extract<QuestOutcome, { kind: 'refused' }>;

/** The offer or the hand-in on screen. */
interface Page {
  kind: 'offer' | 'hand_in';
  questId: string;
  root: HTMLElement;
  /** The quest is accepted or handed in: what comes next. */
  done(completed?: QuestCompletedMessage): void;
  refused(outcome: Refusal): void;
}

/** More pieces than this stand upright, the picture above the name. */
const WIDE_CARDS = 3;

export function createQuestDialogue(options: QuestDialogueOptions): QuestDialogue {
  const { t, store, net, items } = options;
  const { words } = store;
  const busyText = () => t('error.quest_busy');
  let open: { npcId: string; host: DialogueHost } | null = null;
  let page: Page | null = null;

  // --- rows -----------------------------------------------------------------------------------------

  /** What kind of quest it is and for which level. */
  const offered = (kindKey: string, level: number): string =>
    `${t(kindKey)} · ${t('ui.quests.tag.level', { level })}`;
  const stateOf = ({ kind, minLevel }: QuestRow): string => {
    switch (kind) {
      case 'ready':
        return t('ui.quests.tag.ready');
      case 'main':
      case 'side':
        return offered(`ui.quests.tab.${kind}`, minLevel);
      case 'daily':
        return offered('ui.quests.tag.daily', minLevel);
      case 'main_run':
      case 'active':
      case 'daily_run':
        return t('ui.quests.tag.active');
      case 'soon':
        return t('ui.quests.from_level', { level: minLevel });
    }
  };

  const rows = (npcId: string): DialogueRow[] =>
    questRows(npcId, store).map((row) => ({
      id: row.questId,
      group: row.group,
      place: PLACE[row.kind],
      text: words.name(row.questId),
      state: stateOf(row),
      mark: row.kind,
    }));

  /** What the person says once a quest is taken. */
  const progressWords = (task: QuestTask): string =>
    words.text(task.id, task.kind === 'contract' ? 'summary' : 'progress');

  function openRow(questId: string, host: DialogueHost): void {
    const task = store.task(questId);
    const row = open && questRows(open.npcId, store).find((entry) => entry.questId === questId);
    if (!open || !task || !row) return;
    const place = PLACE[row.kind];
    if (place === 'hand_in') showHandIn(open.npcId, host, task);
    else if (place === 'take') showOffer(open.npcId, host, task);
  }

  // --- pages ----------------------------------------------------------------------------------------

  const kindLine = (task: QuestTask): string =>
    [
      t('ui.quests.tag.new'),
      t(`ui.quests.kind.${task.kind}`),
      task.quest?.group && t('ui.quests.kind.group'),
      task.quest?.rare_hunt && t('ui.quests.kind.rare'),
      t('ui.quests.level', { level: task.minLevel }),
    ]
      .filter((part) => typeof part === 'string')
      .join(' · ');

  /** Buttons under the leaf: the gold one, the way back, the reason or the keys. */
  function actionBar(host: DialogueHost, press: () => void, back: string, keys: HTMLElement[]) {
    const gold = primaryButton(host.confirmKey(), press);
    const away = textButton('iron', () => open?.host.closePage(), back);
    const bag = textButton('iron', options.openBag, t('ui.quests.open_bag'));
    bag.hidden = true;
    const reason = h('span', 'dlg-actions__reason', { role: 'alert' });
    const hint = h('span', 'dlg-actions__keys', { 'aria-hidden': true }, keys);
    const element = h('div', 'dlg-actions', {}, gold.element, away, bag, reason, hint);
    return {
      element,
      gold,
      say(text: string | null, bagFull = false) {
        setText(reason, text ?? '');
        hint.hidden = text !== null;
        away.hidden = bagFull;
        bag.hidden = !bagFull;
      },
    };
  }

  /** Common keys of a page: `Enter` presses the gold button unless another button has the focus. */
  const pageKeys =
    (root: HTMLElement, gold: HTMLButtonElement, more: (event: KeyboardEvent) => boolean) =>
    (event: KeyboardEvent): boolean => {
      if (more(event)) return true;
      if (event.key === 'Enter' && !(pressesButton(root) && !isCard(document.activeElement))) {
        gold.click();
        return true;
      }
      return false;
    };

  const escKeys = () => [keyCap(keyText('Escape', t)), h('span', '', {}, t('ui.npc.key_back'))];

  function mount(host: DialogueHost, leafNode: HTMLElement, bar: HTMLElement): HTMLElement {
    const root = h('div', 'dlg-page', {}, leafNode, bar);
    const body = leafNode.querySelector<HTMLElement>('.dlg-quest__scroll');
    const fade = body && scrollFade(body);
    // Once it stands in the window and has its size.
    if (fade) requestAnimationFrame(fade);
    page = null;
    return root;
  }

  function showOffer(npcId: string, host: DialogueHost, task: QuestTask): void {
    const reward = rewardViewOf(task.rewards, store.classId, items);
    const goals = store.steps(task.id);
    const contract = task.kind === 'contract';
    const leafNode = paper(
      'dlg-paper dlg-paper--quest',
      h(
        'div',
        'dlg-quest__scroll',
        {},
        h(
          'div',
          'dlg-quest',
          {},
          h(
            'div',
            'dlg-quest__main',
            {},
            h('p', 'rl-eyebrow', {}, kindLine(task)),
            h('h3', 'rl-ink-title', {}, bindShort(words.name(task.id))),
            h(
              'p',
              'dlg-text dlg-text--quest',
              {},
              bindShort(words.text(task.id, contract ? 'summary' : 'offer')),
            ),
            h(
              'ul',
              'dlg-goals',
              {},
              goals.map((goal) =>
                h(
                  'li',
                  goal.id === HAND_IN ? 'is-hand-in' : '',
                  {},
                  h('span', 'goal__pip', { 'aria-hidden': true }),
                  h('span', '', {}, bindShort(goal.text)),
                  goal.need > 1 && h('b', '', {}, `${goal.need}×`),
                ),
              ),
            ),
          ),
          h(
            'div',
            'dlg-quest__side',
            {},
            h('h4', 'rl-ink-h', {}, t('ui.quests.reward')),
            rewardList(reward, items, t, '', (id) => aboutItem(id, store, items, t)),
            reward.choice.length > 0 &&
              h(
                'div',
                'dlg-quest__choice',
                {},
                h('small', '', {}, t('ui.quests.reward_choose')),
                h(
                  'span',
                  'dlg-quest__pieces',
                  {},
                  reward.choice.map((id) => {
                    const slot = rewardSlot(id, 1, items);
                    const name = itemName(id, items, t);
                    const about = aboutItem(id, store, items, t);
                    slot.setAttribute('title', about === null ? name : `${name}\n${about}`);
                    slot.setAttribute('role', 'img');
                    slot.setAttribute('aria-label', name);
                    return slot;
                  }),
                ),
              ),
          ),
        ),
      ),
    );
    const accept = () => {
      if (!net.start({ action: 'accept', npcId, questId: task.id })) {
        bar.say(busyText());
        return;
      }
      bar.say(null);
      bar.gold.set({ text: t('ui.shop.saving'), busy: true });
    };
    const bar = actionBar(host, accept, t('ui.quests.not_now'), escKeys());
    bar.gold.set({ text: t('ui.quests.accept') });
    const root = mount(host, leafNode, bar.element);
    host.openPage(
      root,
      pageKeys(root, bar.gold.element, () => false),
    );
    page = {
      kind: 'offer',
      questId: task.id,
      root,
      done() {
        options.gesture(npcId);
        if (hasMore(npcId, task)) host.closePage(progressWords(task));
        else showTaken(host, task);
      },
      refused(outcome) {
        bar.gold.set({ text: t('ui.quests.accept') });
        bar.say(t(outcome.i18nKey, outcome.params));
      },
    };
    host.focus(bar.gold.element);
  }

  function showHandIn(npcId: string, host: DialogueHost, task: QuestTask): void {
    const reward = rewardViewOf(task.rewards, store.classId, items);
    const { choice } = reward;
    let picked: string | null = null;
    let busy = false;

    const cards = choice.map((id, index) => pieceCard(id, index, () => pick(id)));
    const row = h('div', `dlg-pick ${choice.length > WIDE_CARDS ? 'dlg-pick--many' : ''}`, {
      role: 'radiogroup',
      'aria-label': t('ui.quests.reward_choose'),
    });
    setVars(row, { '--n': choice.length });
    setKids(row, cards);

    const label = () =>
      bar.gold.set(
        busy
          ? { text: t('ui.shop.saving'), busy: true }
          : choice.length > 0 && picked === null
            ? { text: t('ui.quests.choose_reward'), off: true }
            : { text: t('ui.quests.complete') },
      );
    const pick = (id: string) => {
      if (busy) return;
      picked = id;
      bar.say(null);
      for (const card of cards) {
        const on = card.dataset.id === id;
        card.setAttribute('aria-checked', String(on));
        card.tabIndex = on ? 0 : -1;
        if (!on) continue;
        focusOn(card);
        card.scrollIntoView({ block: 'nearest' });
      }
      label();
    };
    const finish = () => {
      if (busy || (choice.length > 0 && picked === null)) return;
      const request = { action: 'turn_in', npcId, questId: task.id } as const;
      if (!net.start(picked === null ? request : { ...request, choice: picked })) {
        bar.say(busyText());
        return;
      }
      busy = true;
      bar.say(null);
      label();
    };

    const words_ =
      task.kind === 'contract' ? t('ui.quests.contract_done') : words.text(task.id, 'complete');
    const leafNode = paper(
      `dlg-paper dlg-paper--quest ${choice.length > 0 ? 'has-pick' : ''}`.trimEnd(),
      h(
        'div',
        'dlg-quest__scroll',
        {},
        h(
          'div',
          'dlg-quest',
          {},
          h(
            'div',
            'dlg-quest__main',
            {},
            h('p', 'rl-eyebrow', {}, t('ui.quests.completed')),
            h('h3', 'rl-ink-title', {}, bindShort(words.name(task.id))),
            h('p', 'dlg-text dlg-text--quest', {}, bindShort(words_)),
          ),
          h(
            'div',
            'dlg-quest__side',
            {},
            h('h4', 'rl-ink-h', {}, t('ui.quests.reward')),
            rewardList(reward, items, t, '', (id) => aboutItem(id, store, items, t)),
          ),
        ),
      ),
      choice.length > 0 &&
        h('div', 'dlg-choice', {}, h('h4', 'rl-ink-h', {}, t('ui.quests.reward_choose')), row),
    );
    const keys = [
      ...(choice.length > 0
        ? [keyCap('←'), keyCap('→'), h('span', '', {}, t('ui.quests.choice_hint'))]
        : []),
      ...escKeys(),
    ];
    const bar = actionBar(host, finish, t('ui.quests.not_yet'), keys);
    label();
    const root = mount(host, leafNode, bar.element);
    host.openPage(
      root,
      pageKeys(root, bar.gold.element, (event) => {
        const step = CARD_STEPS[event.key];
        if (step === undefined || choice.length === 0) return false;
        const at = picked === null ? (step > 0 ? -1 : 0) : choice.indexOf(picked);
        const id = choice[(at + step + choice.length) % choice.length];
        if (id !== undefined) pick(id);
        return true;
      }),
    );
    page = {
      kind: 'hand_in',
      questId: task.id,
      root,
      done(completed) {
        options.gesture(npcId);
        const next = completed?.next ?? null;
        const nextTask = next === null ? null : store.task(next);
        // M4.17: only the story goes on by itself; a side quest or a contract ends at the list.
        const goesOn = task.kind === 'main' && nextTask?.kind === 'main';
        if (goesOn && nextTask.giver === npcId) showOffer(npcId, host, nextTask);
        else host.closePage();
      },
      refused(outcome) {
        busy = false;
        label();
        bar.say(t(outcome.i18nKey, outcome.params), outcome.reason === 'bag_full');
      },
    };
    host.focus(cards[0] ?? bar.gold.element);
  }

  /** One piece to pick: picture, name, how it compares with the worn one. */
  function pieceCard(itemId: string, index: number, pick: () => void): HTMLButtonElement {
    const item = items ? catalogItem(items, itemId) : undefined;
    const buyer = options.buyer();
    const locked = item !== undefined && isTooHigh(item, buyer);
    const chip =
      item && items
        ? locked
          ? h(
              'span',
              'rl-chip rl-chip--lock rl-chip--ink',
              {},
              lineIcon('lock'),
              t('ui.quests.from_level', { level: item.reqLevel }),
            )
          : comparisonChip(
              compareWithWorn(item, wornFor(item, options.model, items), buyer),
              false,
              t,
            )
        : null;
    chip?.classList.add('rl-chip--ink');
    const name = h('b', 'rl-ink-rarity', {}, itemName(itemId, items, t));
    const card = h(
      'button',
      'pick-card',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': false,
        tabindex: index === 0 ? 0 : -1,
        'data-id': itemId,
        'data-ui-sound': 'off',
        title: aboutItem(itemId, store, items, t),
      },
      rewardSlot(itemId, 1, items),
      h('span', 'pick-card__text', {}, name, chip),
      h('span', 'pick-card__tick', { 'aria-hidden': true }, lineIcon('check')),
    );
    setRarity(card, rarityColor(items, item?.rarity ?? 'common'));
    card.addEventListener('click', pick);
    return card;
  }

  /** Something else to take or to hand in here; other contracts only for somebody who just took one. */
  const hasMore = (npcId: string, taken: QuestTask): boolean =>
    questRows(npcId, store).some(
      ({ kind }) =>
        kind === 'ready' ||
        kind === 'main' ||
        kind === 'side' ||
        (kind === 'daily' && taken.kind === 'contract'),
    );

  /** „Co dál“: what to do now, where that is and how far. */
  function nextStep(task: QuestTask): HTMLElement | null {
    const self = options.self();
    const target = self && store.targetOf(task.id, self);
    if (!target) return null;
    const { place, way } = wayText(target, self, words, t);
    // „Ohlas se: Strážný Hynek“ names the person already.
    const where = target.goal.includes(place) ? way : [place, way].filter(Boolean).join(' · ');
    return h(
      'section',
      'dlg-next',
      {},
      h('h4', 'rl-ink-h', {}, t('ui.quests.next_step')),
      h(
        'div',
        'dlg-next__row',
        {},
        questMark(runningMark(task.kind, target.ready)),
        h('p', '', {}, h('b', '', {}, bindShort(target.goal)), h('span', '', {}, where)),
      ),
    );
  }

  /** What a person says about a running quest, and „Co dál“ under it. */
  const heardPaper = (task: QuestTask, state: string, text: string): HTMLElement =>
    paper(
      'dlg-paper dlg-paper--quest dlg-paper--heard',
      h(
        'div',
        'dlg-quest__scroll',
        {},
        h('p', 'rl-eyebrow', {}, `${state} · ${bindShort(words.name(task.id))}`),
        h('p', 'dlg-text', {}, bindShort(text)),
      ),
      nextStep(task),
    );

  /** Just taken: where to go, and the gold button is the way out. */
  function showTaken(host: DialogueHost, task: QuestTask): void {
    const leafNode = heardPaper(task, t('ui.quests.taken'), progressWords(task));
    const bar = actionBar(host, () => host.leave(), t('ui.shop.back_to_talk'), escKeys());
    bar.gold.set({ text: t('ui.quests.set_off') });
    const root = mount(host, leafNode, bar.element);
    host.openPage(
      root,
      pageKeys(root, bar.gold.element, () => false),
    );
    host.focus(bar.gold.element);
  }

  function showSay(host: DialogueHost, task: QuestTask, text: string): void {
    const leafNode = heardPaper(task, t('ui.quests.heard'), text);
    const gold = primaryButton(host.confirmKey(), () => host.closePage());
    gold.set({ text: t('ui.quests.go_on') });
    const root = mount(host, leafNode, h('div', 'dlg-actions', {}, gold.element));
    host.openPage(
      root,
      pageKeys(root, gold.element, () => false),
    );
    host.focus(gold.element);
  }

  /** The page of this quest, if it is still on screen („Teď ne“ and `Esc` leave it behind). */
  const pageOf = (questId: string): Page | null =>
    page?.questId === questId && page.root.isConnected ? page : null;

  /** What the request wanted is so already (its answer got lost or came late). */
  const isSo = ({ action, questId }: Pick<QuestRequest, 'action' | 'questId'>): boolean =>
    store.available && (store.progress(questId) !== null) === (action === 'accept');

  /** An answer the open page did not get: its quest runs, or is finished, all the same. */
  function follow(): void {
    const shown = page && pageOf(page.questId);
    if (!shown || net.waitsFor(shown.questId)) return;
    const action = shown.kind === 'offer' ? 'accept' : 'turn_in';
    if (isSo({ action, questId: shown.questId })) shown.done();
  }

  return {
    rows,
    open: openRow,
    attach(npcId, host) {
      open = { npcId, host };
      const stop = store.subscribe(() => {
        host.refresh();
        // The message that changed the store may settle the page itself, with more to say.
        queueMicrotask(follow);
      });
      return () => {
        stop();
        if (open?.host === host) open = null;
        page = null;
        net.reset();
      };
    },
    speaksFirst(npcId) {
      for (const [questId, { stage, counts }] of store.who()?.active ?? []) {
        for (const goal of store.task(questId)?.stages[stage] ?? []) {
          if (goal.kind !== 'talk' || goal.npc !== npcId || (counts[goal.id] ?? 0) > 0) continue;
          if (words.optional(questSayKey(questId, goal.id)) !== null) return true;
        }
      }
      return false;
    },
    onUpdate({ questId, entry }, before) {
      const task = store.task(questId);
      if (!open || !task || !entry) return;
      const { npcId, host } = open;
      // The goal may belong to the stage that this very change closed.
      const heard = task.stages
        .slice(0, entry.stage + 1)
        .flat()
        .find(
          (goal) =>
            goal.kind === 'talk' &&
            goal.npc === npcId &&
            (entry.counts[goal.id] ?? 0) > 0 &&
            (before?.counts[goal.id] ?? 0) === 0,
        );
      if (!heard) return;
      const text = words.optional(questSayKey(questId, heard.id));
      if (text !== null) showSay(host, task, text);
    },
    onCompleted(message) {
      const shown = pageOf(message.questId);
      if (shown?.kind === 'hand_in') shown.done(message);
    },
    settled(outcome) {
      const { request } = outcome;
      const shown = pageOf(request.questId);
      if (outcome.kind === 'done') shown?.done(outcome.completed);
      else if (request.action === 'abandon') return;
      else if (isSo(request)) shown?.done();
      else if (shown) shown.refused(outcome);
      else options.notice(outcome.i18nKey, outcome.params);
    },
  };
}

const CARD_STEPS: Readonly<Record<string, 1 | -1 | undefined>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};
const isCard = (element: Element | null): boolean =>
  element?.classList.contains('pick-card') === true;
