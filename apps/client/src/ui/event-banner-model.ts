/**
 * M5.1 events lite (docs/milestones/M5.1.md §8, docs/modules/client-events.md): what the event
 * banner under the compass and the `XP ×N` badge by the XP bar show, as pure functions of the
 * event store. The DOM files (`event-banner.ts`, `xp-boost-badge.ts`) only render these views.
 * Every text is an i18n key with params; the client shows server numbers only (shares, waves,
 * mobs left, time left from `remainingMs` at receipt).
 */
import type { EventProgressMessage } from '@ronnage/protocol';
import { remainingOf, type EventEntry } from '../events/event-store';
import type { MessageParams } from '../i18n/translator';

/** A text to translate: i18n key plus ICU params. */
export interface EventText {
  key: string;
  params?: MessageParams;
}

/** Client keys of M5.1 (`ui.events.*`, required by tools/content-build/src/events-i18n-keys.ts). */
export const EVENT_UI_KEYS = {
  bannerLabel: 'ui.events.banner_label',
  bannerAnnounced: 'ui.events.banner_announced',
  bannerWave: 'ui.events.banner_wave',
  bannerMobsLeft: 'ui.events.banner_mobs_left',
  bannerTimeLeft: 'ui.events.banner_time_left',
  bannerSuccess: 'ui.events.banner_success',
  bannerFailure: 'ui.events.banner_failure',
  contributionLabel: 'ui.events.contribution_label',
  contributionEligible: 'ui.events.contribution_eligible',
  contributionNotEligible: 'ui.events.contribution_not_eligible',
  rewardTitle: 'ui.events.reward_title',
  rewardXp: 'ui.events.reward_xp',
  rewardItemQty: 'ui.events.reward_item_qty',
  rewardItemsForfeited: 'ui.events.reward_items_forfeited',
  rewardXpForfeited: 'ui.events.reward_xp_forfeited',
  journalReward: 'ui.events.journal_reward',
  xpBadge: 'ui.events.xp_badge',
  xpBadgeTitle: 'ui.events.xp_badge_title',
  xpBadgeUntil: 'ui.events.xp_badge_until',
  xpBadgeManual: 'ui.events.xp_badge_manual',
  eventMob: 'ui.events.event_mob',
} as const;

/** R2.3: words of the chains (tools/content-build/src/event-chain-i18n-keys.ts, content/i18n/cs.event-chain.yaml). */
export const EVENT_CHAIN_KEYS = {
  announced: 'ui.events.chain.announced',
  douse: 'ui.events.chain.douse',
  hunt: 'ui.events.chain.hunt',
  defend: 'ui.events.chain.defend',
  threatNear: 'ui.events.chain.threat_near',
  threat: 'ui.events.chain.threat',
  success: 'ui.events.chain.success',
  failure: 'ui.events.chain.failure',
  reward: 'ui.events.chain.reward',
  rewardPartial: 'ui.events.chain.reward_partial',
  journalPartial: 'ui.events.chain.journal_partial',
  fire: 'ui.events.chain.fire',
  dousing: 'ui.events.chain.dousing',
  marker: 'ui.events.chain.marker',
  markerFire: 'ui.events.chain.marker_fire',
  legend: 'ui.events.chain.legend',
} as const;

/** What a step calls the things it is about; absent = a fire and the store, as in the first chain. */
interface StepWords {
  readonly task?: string;
  readonly threatNear?: string;
  readonly threat?: string;
}
const HIGH_WATER_BOAT: StepWords = {
  task: 'ui.shoals.chain.hold',
  threatNear: 'ui.shoals.chain.threat_near',
  threat: 'ui.shoals.chain.threat',
};
/** P5: by chain and step. A chain that brings other things than fires and a store has its line here. */
const STEP_WORDS: Readonly<Record<string, Readonly<Record<string, StepWords>>>> = {
  'event.high_water': {
    lamps: { task: 'ui.shoals.chain.light' },
    stranded: HIGH_WATER_BOAT,
    dragged: { task: 'ui.shoals.chain.follow' },
  },
};
export function stepWordsOf(chainId: string, stepId: string | undefined): StepWords {
  const steps = Object.hasOwn(STEP_WORDS, chainId) ? STEP_WORDS[chainId]! : {};
  return stepId !== undefined && Object.hasOwn(steps, stepId) ? steps[stepId]! : {};
}
/** A lamp that went out instead of a fire (`EventStepGuide.lights`). */
export const EVENT_LAMP_KEYS = {
  lamp: 'ui.shoals.chain.lamp',
  lighting: 'ui.shoals.lamp.lighting',
  markerLamp: 'ui.shoals.chain.marker_lamp',
} as const;

/** The time left turns "urgent" (stronger colour) in the last minute of a running invasion. */
export const EVENT_URGENT_MS = 60_000;

/**
 * Time left as `m:ss` (seconds rounded up, so the banner never shows 0:00 while time remains;
 * `h:mm:ss` from one hour).
 */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

export type EventBannerState = 'announced' | 'running' | 'success' | 'failure';

export interface ContributionView {
  /** Fill of the bar, 0..100. */
  pct: number;
  /** `contribution_label {share}` (ICU percent). */
  text: EventText;
  /** `contribution_eligible` / `contribution_not_eligible`. */
  note: EventText;
  eligible: boolean;
}

export interface EventBannerView {
  /** CSS state (`event-banner--<state>`). */
  state: EventBannerState;
  /** Small label above the name (`banner_label`). */
  label: EventText;
  /** The event's name (its `nameKey`). */
  title: EventText;
  /** The status line, in order (announce countdown | wave, mobs left, time left | result). */
  parts: EventText[];
  /** Own contribution (running and success, once the server sent a share), else null. */
  contribution: ContributionView | null;
  /** True while a countdown runs (the banner needs its 1 s timer). */
  ticks: boolean;
  /** Last minute of the time limit. */
  urgent: boolean;
  /** R2.3: what is defended is about to be lost. */
  threat?: true;
}

export function contributionView(progress: EventProgressMessage | null): ContributionView | null {
  if (!progress) return null;
  const share = Math.min(1, Math.max(0, progress.share));
  return {
    pct: Math.round(share * 1000) / 10,
    text: { key: EVENT_UI_KEYS.contributionLabel, params: { share } },
    note: {
      key: progress.eligible
        ? EVENT_UI_KEYS.contributionEligible
        : EVENT_UI_KEYS.contributionNotEligible,
    },
    eligible: progress.eligible,
  };
}

/**
 * The banner at `nowMs` for the active invasion (null = hidden: no invasion or `ended`). The XP
 * boost has its own badge, never the banner.
 */
export function eventBannerView(
  invasion: EventEntry | null,
  progress: EventProgressMessage | null,
  nowMs: number,
): EventBannerView | null {
  if (!invasion || invasion.state.kind !== 'invasion') return null;
  const { state } = invasion;
  const base = {
    label: { key: EVENT_UI_KEYS.bannerLabel },
    title: { key: state.nameKey },
  };
  const remaining = remainingOf(invasion, nowMs);
  const clock = remaining === null ? null : formatClock(remaining);
  switch (state.phase) {
    case 'announced':
      return {
        ...base,
        state: 'announced',
        parts:
          clock === null ? [] : [{ key: EVENT_UI_KEYS.bannerAnnounced, params: { time: clock } }],
        contribution: null,
        ticks: clock !== null,
        urgent: false,
      };
    case 'running': {
      const parts: EventText[] = [];
      if (state.wave !== undefined && state.waves !== undefined && state.wave > 0) {
        parts.push({
          key: EVENT_UI_KEYS.bannerWave,
          params: { wave: state.wave, waves: state.waves },
        });
      }
      if (state.mobsLeft !== undefined) {
        parts.push({ key: EVENT_UI_KEYS.bannerMobsLeft, params: { count: state.mobsLeft } });
      }
      if (clock !== null)
        parts.push({ key: EVENT_UI_KEYS.bannerTimeLeft, params: { time: clock } });
      return {
        ...base,
        state: 'running',
        parts,
        contribution: contributionView(progress),
        ticks: clock !== null,
        urgent: remaining !== null && remaining <= EVENT_URGENT_MS,
      };
    }
    case 'success':
      return {
        ...base,
        state: 'success',
        parts: [{ key: EVENT_UI_KEYS.bannerSuccess }],
        contribution: contributionView(progress),
        ticks: false,
        urgent: false,
      };
    case 'failure':
      return {
        ...base,
        state: 'failure',
        parts: [{ key: EVENT_UI_KEYS.bannerFailure }],
        contribution: null,
        ticks: false,
        urgent: false,
      };
    case 'ended':
      return null;
  }
}

// --- XP boost badge ---------------------------------------------------------------------------

export interface XpBoostBadgeView {
  /** `xp_badge {factor}` (`XP ×2`). */
  text: EventText;
  /** Tooltip lines: `xp_badge_title {factor}`, then `xp_badge_until {at}` and/or `xp_badge_manual`. */
  title: EventText[];
  factor: number;
}

/**
 * The badge for the active boost (null = hidden: none, `ended` or factor ≤ 1). `at` of the
 * tooltip = client receipt time + `remainingMs` (epoch ms for ICU `{at, time, short}`).
 */
export function xpBoostBadgeView(boost: EventEntry | null): XpBoostBadgeView | null {
  if (!boost || boost.state.kind !== 'xp_boost' || boost.state.phase === 'ended') return null;
  const factor = boost.state.xpFactor ?? 1;
  if (factor <= 1) return null;
  const title: EventText[] = [{ key: EVENT_UI_KEYS.xpBadgeTitle, params: { factor } }];
  if (boost.state.remainingMs !== undefined) {
    title.push({
      key: EVENT_UI_KEYS.xpBadgeUntil,
      params: { at: boost.receivedAtMs + boost.state.remainingMs },
    });
  }
  if (boost.state.xpSource === 'manual') title.push({ key: EVENT_UI_KEYS.xpBadgeManual });
  return { text: { key: EVENT_UI_KEYS.xpBadge, params: { factor } }, title, factor };
}
