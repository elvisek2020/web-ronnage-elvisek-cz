/**
 * P1: what one sees and hears of the sea outside of its layer (lane PICTURE, docs/milestones/T1.md §7.4, docs/modules/client-tide.md): the line under the
 * minimap, the surf, the bell, the chain and the boats, and the words beside the four seconds before a ride.
 */
import { wadeStepOf, type TideNow } from '@ronnage/shared';
import { SEA_TONE_REACH } from '../../audio/sea-tones';
import type { WorldContext } from '../../host/context';
import { DEVICE_STORAGE } from '../../host/tokens';
import type { TideLayer } from '../../render/tide';
import { bakedTideGuide, type TideSource } from '../../tide/tide-now';
import { PACE } from '../calm/public';
import type { TidePart } from './part';

/** So many times a character is also told in words what the ring means. */
const CARRY_WORDS = 3;
/** The line and the sounds look at the sea this often (ms). */
const LOOK_MS = 200;
/** The surf at low and at high water, times the river of the port, and one step of it. */
const SURF = { low: 0.45, high: 1.7, step: 0.05 } as const;
/** The bell strikes at both ends of its swing (`bellAngle`), so often, then only its last strokes hang in the air. */
const STROKE = { firstMs: 650, everyMs: 2_618, count: 6 } as const;
/** Between two creaks of a boat and two blows of the chain (ms): at least, and so much more by chance. */
const PAUSE = { boat: [5_000, 7_000], link: [7_000, 11_000] } as const;

/** So long after the words of a new level the ones about the water follow (ms). */
const STEP_WORD_MS = 4_500;

/** What a new level changes in the water: null = nothing. Pure. */
export function wadeWordOf(
  before: number,
  level: number,
  stepAt: (level: number) => number | null,
) {
  const [was, is] = [stepAt(before), stepAt(level)];
  if (was === null || level <= before) return null;
  if (is === null) return 'ui.shoals.step_none';
  return is > was ? 'ui.shoals.step' : null;
}

/** Minutes and seconds, 3:20. */
export const clockText = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Which words say what the sea does now. */
export const tideWords = ({ phase, warning }: Pick<TideNow, 'phase' | 'warning'>): string =>
  `ui.tide.${warning ? 'warning' : phase}`;

/** Number of the stroke of the bell that is due, `sinceMs` after the warning began; 0 = none. */
export const strokeAt = (sinceMs: number): number =>
  sinceMs < STROKE.firstMs
    ? 0
    : Math.min(STROKE.count, 1 + Math.floor((sinceMs - STROKE.firstMs) / STROKE.everyMs));

export function tidePicture(
  ctx: WorldContext,
  tide: TideSource,
  layer: TideLayer | null,
): TidePart {
  /** One word less to say; null = he knows it by now. The ring asks only when a wait begins. */
  const words = (): string | null => {
    const key = `ronnage.tide-carry.v1.${ctx.character.id}`;
    const store = ctx.find(DEVICE_STORAGE);
    const said = Number(store?.getItem(key) ?? 0) || 0;
    if (said >= CARRY_WORDS) return null;
    store?.setItem(key, String(said + 1));
    return ctx.t('ui.tide.carry');
  };

  tide.loadBoat = (ground) => layer?.loadBoat(ground);

  let lookedAt = Number.NEGATIVE_INFINITY;
  let wasShown = false;
  /** The last stroke that was heard or missed; null = the sea was not seen before, so a warning that runs already stays quiet. */
  let stroke: number | null = null;
  const walkMps = bakedTideGuide()?.movement.walkMps ?? 0;
  let level: number | null = null;
  let word: { readonly key: string; readonly atMs: number } | null = null;
  const nextAt = { boat: 0, link: 0 };

  const showLine = (now: TideNow | null) => {
    if (!now && !wasShown) return;
    wasShown = now !== null;
    ctx.nav.setTide(
      now && {
        text: ctx.t(tideWords(now), { time: clockText(now.leftMs) }),
        hint: ctx.t('ui.tide.hint'),
      },
    );
  };

  const sound = (now: TideNow, nowMs: number) => {
    const { audio } = ctx;
    const self = ctx.me.pose();
    const rise = (self && tide.ground?.riseAt(self.x, self.z)) ?? 0;
    const level = rise * (SURF.low + (SURF.high - SURF.low) * now.share);
    audio.setSurf(rise > 0 ? Math.round(level / SURF.step) * SURF.step : null);
    const due = now.warning ? strokeAt(tide.warningMs - now.leftMs) : 0;
    const strikes = stroke !== null && due > stroke;
    stroke = due;
    if (!self || !layer) return;
    const boatM = SEA_TONE_REACH.creak.farM;
    const heard = layer.heardFrom(self, { boatM, linkM: SEA_TONE_REACH.clank.farM });
    if (strikes && heard.bell) audio.seaTone('bell', heard.bell);
    for (const [kind, tone] of [
      ['boat', 'creak'],
      ['link', 'clank'],
    ] as const) {
      const at = heard[kind];
      if (!at || nowMs < nextAt[kind]) continue;
      const [least, more] = PAUSE[kind];
      nextAt[kind] = nowMs + least + more * Math.random();
      audio.seaTone(tone, at);
    }
  };

  const silence = () => {
    if (stroke !== null) ctx.audio.setSurf(null);
    stroke = null;
  };

  return {
    carry(carry) {
      layer?.carry(carry, words);
      // Whoever is about to be taken along stands still, and the ring fills.
      if (carry) ctx.find(PACE)?.keep(carry.remainingMs);
    },
    died: () => layer?.carry(null),
    // Silence after a reconnection means nothing takes the character, and a wait that still runs is told again right after this.
    selfReady: () => layer?.carry(null),
    levelChanged(now) {
      const key =
        // The first number of a visit is no new level.
        level === null || level === 0
          ? null
          : wadeWordOf(level, now, (one) => wadeStepOf(one, tide.rules.step_mps, walkMps));
      level = now;
      if (key) word = { key, atMs: performance.now() + STEP_WORD_MS };
    },
    roomChanged: silence,
    zoneChanged() {
      lookedAt = Number.NEGATIVE_INFINITY;
      if (tide.zone) return;
      showLine(null);
      silence();
    },
    frame(nowMs) {
      if (word && nowMs >= word.atMs) {
        ctx.notice(word.key);
        ctx.journal({ i18nKey: word.key });
        word = null;
      }
      if (nowMs - lookedAt < LOOK_MS) return;
      lookedAt = nowMs;
      level ??= ctx.me.level;
      const now = tide.now();
      showLine(now);
      if (now) sound(now, nowMs);
    },
    dispose() {
      showLine(null);
      silence();
    },
  };
}
