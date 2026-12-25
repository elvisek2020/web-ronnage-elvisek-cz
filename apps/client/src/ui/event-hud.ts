/**
 * M5.1 events lite in the world HUD (docs/milestones/M5.1.md §8, docs/modules/client-events.md):
 * glues the event store to the banner under the compass, the reward card below it, the `XP ×N`
 * badge in the XP bar and the Deník. One instance per world visit; `features/events` feeds it the three
 * validated S->C messages and resets it on a new room.
 */
import type { ItemCatalog } from '@ronnage/content-schema';
import type {
  EventProgressMessage,
  EventRewardMessage,
  EventStateMessage,
} from '@ronnage/protocol';
import { journalOfEventReward, type JournalEntry } from '../chat/journal';
import { eventRewardText } from '../events/event-reward';
import { EventStore } from '../events/event-store';
import type { Translate } from '../i18n/translator';
import { itemArt } from './art-icon';
import { el } from './dom';
import { createEventBanner } from './event-banner';
import { createXpBoostBadge } from './xp-boost-badge';

/** How long the reward card stays on screen (ms). */
export const EVENT_REWARD_TOAST_MS = 8_000;

export interface EventHud {
  /** Banner and reward card, for the `hud__events` slot (`WorldHud.mountEvents`). */
  readonly elements: HTMLElement[];
  /** The `XP ×N` badge, for the XP bar (`ProgressHud.mountBoostBadge`). */
  readonly badge: HTMLElement;
  readonly store: EventStore;
  state(message: EventStateMessage): void;
  progress(message: EventProgressMessage): void;
  reward(message: EventRewardMessage): void;
  /** A new room or leaving: forget the events (the server re-sends them after `self`). */
  reset(): void;
  destroy(): void;
}

export interface EventHudOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  /** The world screen (gets `data-event-banner` / `data-event-reward`). */
  host: HTMLElement | null;
  /** Adds a Deník line (`ChatController.addJournal`). */
  journal: (entry: JournalEntry) => void;
  now?: () => number;
}

export function createEventHud(options: EventHudOptions): EventHud {
  const { t } = options;
  const now = options.now ?? Date.now;
  const store = new EventStore();
  const banner = createEventBanner({ t, host: options.host, now });
  const badge = createXpBoostBadge(t);

  const rewardTitle = el('strong', { className: 'event-reward__title' });
  const rewardName = el('span', { className: 'event-reward__name' });
  const rewardDetails = el('span', { className: 'event-reward__details' });
  const rewardForfeited = el('span', { className: 'event-reward__forfeited' });
  const rewardCard = el(
    'div',
    { className: 'event-reward', attrs: { role: 'status', 'aria-live': 'polite' } },
    rewardTitle,
    rewardName,
    rewardDetails,
    rewardForfeited,
  );
  rewardCard.hidden = true;
  let rewardTimer: ReturnType<typeof setTimeout> | null = null;
  const hideReward = () => {
    if (rewardTimer) clearTimeout(rewardTimer);
    rewardTimer = null;
    rewardCard.hidden = true;
    options.host?.removeAttribute('data-event-reward');
  };
  const showReward = (message: EventRewardMessage) => {
    const text = eventRewardText(message, options.catalog, t);
    rewardTitle.textContent = text.title;
    rewardName.textContent = text.name;
    // „+120 XP, 30 zlatých“, below it the items; money and items carry their icon (M4.15). A piece never
    // breaks (M4.16), so an icon cannot stay alone at the end of a line.
    const pieces = text.parts.map((part) => {
      const art = text.icons.find((entry) => entry.text === part);
      const icon = art ? [itemArt(art.itemId, art.icon, 'event-reward__icon')] : [];
      const words = el('span', { text: part });
      const piece = el('span', { className: 'event-reward__piece' }, ...icon, words);
      return { piece, item: art !== undefined && art.itemId.startsWith('item.') };
    });
    rewardDetails.replaceChildren(
      ...[false, true].flatMap((items) => {
        const line = pieces.filter(({ item }) => item === items).map(({ piece }) => piece);
        if (line.length === 0) return [];
        const row = el('span', { className: 'event-reward__line' });
        line.forEach((piece, index) => row.append(index > 0 ? ', ' : '', piece));
        return [row];
      }),
    );
    const notes = [text.forfeited, text.xpForfeited].filter((note) => note !== null);
    rewardForfeited.textContent = notes.join(' ');
    rewardForfeited.hidden = notes.length === 0;
    rewardCard.hidden = false;
    options.host?.setAttribute('data-event-reward', '');
    if (rewardTimer) clearTimeout(rewardTimer);
    rewardTimer = setTimeout(hideReward, EVENT_REWARD_TOAST_MS);
  };

  const unsubscribe = store.subscribe((change) => {
    if (change.type === 'reward') {
      showReward(change.reward);
      for (const entry of journalOfEventReward(change.reward, options.catalog, t)) {
        options.journal(entry);
      }
      return;
    }
    banner.update(store.invasion, store.progress);
    badge.update(store.xpBoost);
  });

  return {
    elements: [banner.element, rewardCard],
    badge: badge.element,
    store,
    state(message) {
      store.applyState(message, now());
    },
    progress(message) {
      store.applyProgress(message);
    },
    reward(message) {
      store.applyReward(message);
    },
    reset() {
      store.reset();
      banner.update(null, null);
      badge.update(null);
    },
    destroy() {
      unsubscribe();
      banner.destroy();
      hideReward();
    },
  };
}
