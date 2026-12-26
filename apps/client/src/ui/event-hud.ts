/**
 * M5.1 events lite in the world HUD (docs/milestones/M5.1.md §8, docs/modules/client-events.md):
 * glues the event store to the banner under the compass, the reward card below it, the `XP ×N`
 * badge in the XP bar and the Deník. One instance per world visit; `features/events` feeds it the
 * validated S->C messages and resets it on a new room. R2.3: the step of a chain has a banner of its own; with a raid at the same
 * time both take the place of one (`data-event-banner="2"`, styles/events.css), so nothing below them moves twice. R2.4: a guest (the own
 * private fight) has that place for itself while it is shown (`data-encounter`).
 */
import type { EventChainGuide, ItemCatalog } from '@ronnage/content-schema';
import type {
  EventAftermathMessage,
  EventProgressMessage,
  EventRewardMessage,
  EventStateMessage,
} from '@ronnage/protocol';
import { journalOfEventReward, type JournalEntry } from '../chat/journal';
import { bakedEventGuide } from '../events/event-guide';
import { eventRewardText } from '../events/event-reward';
import { EventStore } from '../events/event-store';
import type { Translate } from '../i18n/translator';
import { itemArt } from './art-icon';
import { el } from './dom';
import { createEventBanner } from './event-banner';
import { eventBannerView } from './event-banner-model';
import { chainBannerView } from './event-chain-banner';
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
  /** R2.3: what stays when a chain is over; kept in the store. */
  aftermath(message: EventAftermathMessage): void;
  /** A new room or leaving: forget the events (the server re-sends them after `self`). */
  reset(): void;
  /** R2.4: a banner of another feature that takes the place of the events; `guestChanged` when it came or went. */
  setGuest(guest: { readonly shown: boolean } | null): void;
  guestChanged(): void;
  /** R2.3: the own level is another one: below the level of a chain it has no banner. */
  levelChanged(): void;
  destroy(): void;
}

export interface EventHudOptions {
  t: Translate;
  catalog: ItemCatalog | null;
  /** The world screen (gets `data-event-banner` / `data-event-reward`). */
  host: HTMLElement | null;
  /** Adds a Deník line (`ChatController.addJournal`). */
  journal: (entry: JournalEntry) => void;
  /** R2.3: the own level now. */
  level: () => number;
  /** R2.3: the chains of the content, the baked ones by default. */
  guide?: readonly EventChainGuide[];
  now?: () => number;
}

export function createEventHud(options: EventHudOptions): EventHud {
  const { t } = options;
  const now = options.now ?? Date.now;
  const store = new EventStore();
  const guide = options.guide ?? bakedEventGuide();
  const banner = createEventBanner({
    t,
    now,
    view: (nowMs) => eventBannerView(store.invasion, store.progress, nowMs),
  });
  // No chain in the content, no second banner on the page.
  const chainBanner =
    guide.length === 0
      ? null
      : createEventBanner({
          t,
          now,
          className: 'event-banner--chain',
          view: (nowMs) =>
            chainBannerView(store.chain, store.chainProgress, guide, options.level(), nowMs, t),
        });
  let guest: { readonly shown: boolean } | null = null;
  const showBanners = () => {
    banner.update();
    chainBanner?.update();
    if (guest?.shown) {
      options.host?.setAttribute('data-event-banner', '');
      options.host?.setAttribute('data-encounter', '');
      return;
    }
    options.host?.removeAttribute('data-encounter');
    const shown = Number(banner.shown) + Number(chainBanner?.shown === true);
    if (shown === 0) options.host?.removeAttribute('data-event-banner');
    else options.host?.setAttribute('data-event-banner', shown === 1 ? '' : String(shown));
  };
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
  /** R2.3: a raid and a step may pay at once, also after a return: one card after the other. */
  let waiting: EventRewardMessage[] = [];
  const hideReward = () => {
    if (rewardTimer) clearTimeout(rewardTimer);
    rewardTimer = null;
    rewardCard.hidden = true;
    options.host?.removeAttribute('data-event-reward');
  };
  const nextReward = () => {
    const next = waiting.shift();
    if (next) showReward(next);
    else hideReward();
  };
  /** The reward of a step is no „reward for the defence of the town“. */
  const ofChain = ({ id, partial }: EventRewardMessage) =>
    partial === true || guide.some((chain) => chain.id === id);
  const showReward = (message: EventRewardMessage) => {
    const text = eventRewardText(message, options.catalog, t, ofChain(message));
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
    rewardTimer = setTimeout(nextReward, EVENT_REWARD_TOAST_MS);
  };

  const unsubscribe = store.subscribe((change) => {
    if (change.type === 'reward') {
      if (rewardTimer) waiting.push(change.reward);
      else showReward(change.reward);
      for (const entry of journalOfEventReward(change.reward, options.catalog, t)) {
        options.journal(entry);
      }
      return;
    }
    showBanners();
    badge.update(store.xpBoost);
  });

  return {
    elements: [banner.element, ...(chainBanner ? [chainBanner.element] : []), rewardCard],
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
    aftermath(message) {
      store.applyAftermath(message, now());
    },
    reset() {
      store.reset();
      showBanners();
      badge.update(null);
    },
    levelChanged: showBanners,
    setGuest: (next) => void (guest = next),
    guestChanged: showBanners,
    destroy() {
      unsubscribe();
      banner.destroy();
      chainBanner?.destroy();
      options.host?.removeAttribute('data-event-banner');
      options.host?.removeAttribute('data-encounter');
      waiting = [];
      hideReward();
    },
  };
}
