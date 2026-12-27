/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): what the banner says about the step of a chain that is announced, runs or has just
 * ended: which chain, which step, what to do, how long, the own part. Pure like `event-banner-model.ts`; the server says only the
 * id of the step and numbers, the words come from the guide of the content.
 */
import type { EventChainGuide } from '@ronnage/content-schema';
import type { EventProgressMessage, EventStateMessage } from '@ronnage/protocol';
import { stepGuideOf } from '../events/event-guide';
import { remainingOf, type EventEntry } from '../events/event-store';
import type { Translate } from '../i18n/translator';
import {
  contributionView,
  EVENT_CHAIN_KEYS,
  EVENT_UI_KEYS,
  EVENT_URGENT_MS,
  stepWordsOf,
  formatClock,
  type EventBannerView,
  type EventText,
} from './event-banner-model';

/** What the step asks for, null for a step this build does not know. */
function taskOf(
  { done = 0, need = 1, step, wave = 0, waves = 1, id }: EventStateMessage,
  guide: readonly EventChainGuide[],
  t: Translate,
): EventText | null {
  const known = stepGuideOf(guide, id, step);
  const { task } = stepWordsOf(id, step);
  switch (known?.kind) {
    case 'douse':
      return { key: task ?? EVENT_CHAIN_KEYS.douse, params: { done, need } };
    case 'hunt':
      return {
        key: task ?? EVENT_CHAIN_KEYS.hunt,
        params: { name: t(`${known.target ?? ''}.name`) },
      };
    case 'defend':
      return { key: task ?? EVENT_CHAIN_KEYS.defend, params: { wave, waves } };
    case undefined:
      return null;
  }
}

/** Below the level of the chain nobody sees a banner: the words the zone hears are enough. */
export const takesPart = (
  guide: readonly EventChainGuide[],
  chainId: string,
  level: number,
): boolean => level >= (guide.find(({ id }) => id === chainId)?.minLevel ?? 0);

export function chainBannerView(
  chain: EventEntry | null,
  progress: EventProgressMessage | null,
  guide: readonly EventChainGuide[],
  level: number,
  nowMs: number,
  /** Only for the name of who is hunted, which stands inside of a sentence. */
  t: Translate,
): EventBannerView | null {
  if (chain?.state.kind !== 'chain' || !takesPart(guide, chain.state.id, level)) return null;
  const { state } = chain;
  const step = stepGuideOf(guide, state.id, state.step);
  const remaining = remainingOf(chain, nowMs);
  const time = remaining === null ? null : formatClock(remaining);
  const base = {
    label: { key: state.nameKey },
    title: { key: step?.nameKey ?? state.nameKey },
    contribution: null,
    ticks: time !== null,
    urgent: false,
  };
  switch (state.phase) {
    case 'announced':
      return {
        ...base,
        state: 'announced',
        parts: time === null ? [] : [{ key: EVENT_CHAIN_KEYS.announced, params: { time } }],
      };
    case 'running': {
      const { mobsLeft, threat } = state;
      const task = taskOf(state, guide, t);
      const words = stepWordsOf(state.id, state.step);
      const losing = threat?.remainingMs !== undefined;
      const parts: EventText[] = [];
      if (losing) {
        const left = Math.max(0, chain.receivedAtMs + (threat.remainingMs ?? 0) - nowMs);
        parts.push({
          key: words.threat ?? EVENT_CHAIN_KEYS.threat,
          params: { time: formatClock(left) },
        });
      } else {
        if (task) parts.push(task);
        // The line holds three things: who stands at the store matters more than how many are on their way.
        if (threat) {
          const { count, need } = threat;
          parts.push({
            key: words.threatNear ?? EVENT_CHAIN_KEYS.threatNear,
            params: { count, need },
          });
        } else if (step?.kind === 'defend' && mobsLeft !== undefined)
          parts.push({ key: EVENT_UI_KEYS.bannerMobsLeft, params: { count: mobsLeft } });
      }
      if (time !== null) parts.push({ key: EVENT_UI_KEYS.bannerTimeLeft, params: { time } });
      return {
        ...base,
        state: 'running',
        parts,
        contribution: contributionView(progress),
        ticks: time !== null || losing,
        urgent: remaining !== null && remaining <= EVENT_URGENT_MS,
        ...(losing && { threat: true }),
      };
    }
    case 'success':
    case 'failure':
      return {
        ...base,
        state: state.phase,
        parts: [{ key: EVENT_CHAIN_KEYS[state.phase] }],
        // Also a lost step pays whoever helped.
        contribution: contributionView(progress),
        ticks: false,
      };
    case 'ended':
      return null;
  }
}
