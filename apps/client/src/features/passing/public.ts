/**
 * When nobody jokes (docs/modules/client-voice.md „Hlášky lidí“): shared by the people who say something to a passer-by and by the companion (D2), and what keeps
 * the two from talking at once. Whoever began goes on.
 */
import type { WorldContext } from '../../host/context';
import { aftermathGuideOf, bakedEventGuide } from '../../events/event-guide';
import { serviceToken } from '@ronnage/shared';
import { ENCOUNTERS } from '../encounters/public';
import { EVENTS } from '../events/public';

/** Smoke lies over this place because its fight was lost: „Dneska nikdo nehořel“ would mock whoever was there. */
export function createSmoke({ me, use }: WorldContext): () => boolean {
  const events = use(EVENTS);
  const guide = bakedEventGuide();
  return () => {
    const at = me.pose();
    return events.aftermaths.some(({ chainId, id }) => {
      const after = at && aftermathGuideOf(guide, chainId, id);
      if (after?.look !== 'smoke') return false;
      return after.places.some(({ x, z, radius }) => Math.hypot(x - at!.x, z - at!.z) <= radius);
    });
  };
}

/** Something that matters more goes on: a fight, an alarm, a talk, a window the player reads. */
export function createAlarm(ctx: WorldContext): () => boolean {
  const { audio, me } = ctx;
  const events = ctx.use(EVENTS);
  return () =>
    !ctx.ready() ||
    me.dead ||
    me.fighting ||
    audio.speaking ||
    ctx.windows.largeOpen ||
    events.invasion !== null ||
    events.chain !== null ||
    ctx.find(ENCOUNTERS)?.own() != null;
}

/** `createAlarm`, or a place full of smoke. A feature that asks for one of them stands behind `events` and `encounters`. */
export function createHush(ctx: WorldContext): () => boolean {
  const [alarm, smoke] = [createAlarm(ctx), createSmoke(ctx)];
  return () => alarm() || smoke();
}

/** Words that stand over somebody's head, also when nothing is heard of them. */
export interface SmallTalk {
  /** Somebody's words stand there. */
  stands(nowMs: number): boolean;
  /** Mine do for so long. */
  begin(showS: number, nowMs: number): void;
}
/** Provided by `passing` when the people have something to say. */
export const SMALL_TALK = serviceToken<SmallTalk>('passing.small_talk');
