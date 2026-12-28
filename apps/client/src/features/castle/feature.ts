/**
 * H1 (docs/modules/client-castle-life.md): the castle Strážov as the own character has woken it, and what one finds there without a list: the bell of the outer gate, the
 * orders, nine embrasures, the seventh step, suits of armour that ask „Kdo tam?“, and Nikdo. Only pictures and words of the client: nothing is sent and nothing is kept.
 * A zone without the castle: nothing is made.
 */
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { KEY_ORDER, type KeyOffer } from '../../host/parts';
import { nearestSpot, SpotVisit } from '../../input/spot-visit';
import {
  BARE_CASTLE,
  CastleLife,
  sightsOf,
  type CastleLook,
  type CastleSpot,
} from '../../render/castle-life';
import { PICK_IDS } from '../../render/pick-ids';
import { castleHook } from '../../render/town/castle-hooks';
import { zoneGuideOf } from '../../world-guide';
import { QUESTS_IN_TALK } from '../npc/public';
import { castleLookOf, kindledSince, quarterOf } from './model';

/** The area of the castle in the content. */
const AREA = 'strazov';
/** What the log says right after `self` was so before. */
const OLD_NEWS_MS = 4_000;
/** The bell first, then whoever answers. */
const ANSWER_MS = 1_500;
const ANSWERS = ['a1', 'a2', 'a3', 'a4', 'a5'] as const;
/** The suit takes its time with the answer. */
const PASS_MS = 2_300;
/** So near the hours are heard (m), and how often somebody looks at the clock (ms). */
const HOURS_M = 140;
const LOOK_MS = 1_000;
/** Words of the round button (docs/modules/client-touch.md): one greets a suit of armour and rings a bell, only the orders are read. */
const SAYS = {
  bell: { key: 'ui.touch.ring', picture: 'use' },
  orders: { key: 'ui.touch.read', picture: 'read' },
  nobody: { key: 'ui.touch.speak_to', picture: 'talk' },
  sight: { key: 'ui.touch.look', picture: 'sight' },
} as const satisfies Record<CastleSpot['kind'], KeyOffer['says']>;
/** Half the width of the grand stairs, and how near one is to the step before it counts (m). */
const STAIRS_M = 2;
const STEP_M = 0.9;
/** A stumble is a stumble: again after this time only (ms). */
const TRIP_PAUSE_MS = 1_500;

/** Out of the recordings there are: tin on tin, and a boot against stone. */
const TIN = 'sfx/shield_knock.m4a';
const BOOT = 'sfx/hit_1.m4a';
const TIN_SOUND = { volume: 0.14, rate: 1.5, refM: 2.5, maxM: 16 } as const;
const BOOT_SOUND = { volume: 0.32, rate: 0.62, refM: 3, maxM: 14 } as const;

export const castleFeature = defineClientFeature({
  // The log of quests is asked when it is needed (`find(QUESTS_IN_TALK)`): naming `quests` here would move it before others that hear the same.
  id: 'castle',
  create(ctx) {
    const { audio, find, guide, journal, me, notice, t, walk, world } = ctx;
    const isBuilt = Object.values(guide?.zones ?? {}).some(({ areas }) =>
      areas.some(({ id }) => id === AREA),
    );
    if (!world || !isBuilt) return {};
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let spots: readonly CastleSpot[] = [];
    let look: CastleLook | null = null;
    let selfAtMs = Number.NEGATIVE_INFINITY;
    let stop: (() => void) | null = null;
    /** Words that come a moment later. */
    let soon: { readonly atMs: number; readonly say: () => void }[] = [];
    const later = (ms: number, say: () => void) => {
      soon.push({ atMs: performance.now() + ms, say });
    };
    let rung = 0;
    let shrugged = 0;
    let quarter: number | null = null;
    let lookedMs = Number.NEGATIVE_INFINITY;
    /** Where the character was before the seventh step (m from its edge). */
    let beforeStep: number | null = null;
    let trippedMs = Number.NEGATIVE_INFINITY;
    let saidStep = false;
    let isLoud = false;

    const nameOf = ({ sight }: CastleSpot) => (sight ? t(sight.nameKey) : '');
    const labelOf = (spot: CastleSpot) => t(`ui.castle_life.${spot.kind}`, { name: nameOf(spot) });
    const busy = () => !ctx.ready() || me.dead || me.fighting || ctx.windows.largeOpen;

    const heightHere = () => {
      const self = me.pose();
      return self && world.heightAt(self.x, self.z);
    };
    const isAtLevel = (spot: CastleSpot) => {
      const height = heightHere();
      return height !== null && layer.isOnFloor(spot, height);
    };
    const atHand = (): CastleSpot | null => {
      const self = me.pose();
      if (!self || me.dead || me.fighting || !world.questKeyFree()) return null;
      return nearestSpot(spots, self, (spot) => (isAtLevel(spot) ? spot.useRadiusM : -1));
    };
    const ringBell = () => {
      const at = castleHook('bell');
      layer.ring(performance.now());
      audio.seaTone('bell', at);
    };
    const visit = new SpotVisit<CastleSpot>({
      self: () => me.pose(),
      grid: () => walk.grid(),
      moveTo: (x, z) => walk.to(x, z),
      use(spot) {
        if (!isAtLevel(spot)) return false;
        const { kind, sight, thing } = spot;
        world.lookAt(sight ?? thing);
        if (kind === 'bell') {
          ringBell();
          const answer = ANSWERS[rung % ANSWERS.length]!;
          rung += 1;
          later(ANSWER_MS, () => notice(`ui.castle.bell.${answer}`));
        } else if (kind === 'orders') {
          notice('ui.castle.orders');
          journal({ i18nKey: 'ui.castle.orders' });
        } else if (kind === 'nobody') {
          notice(`ui.castle_life.silence.${(shrugged % 3) + 1}`);
          shrugged += 1;
        } else notice('ui.castle.embrasure', { name: nameOf(spot) });
        return true;
      },
    });

    const layer = world.addLayer(
      (layers) =>
        new CastleLife(layers, {
          ...{ calm, labelOf },
          // An object of a quest and a person beside it have the key first, so only their plates show it.
          atHand: () => (ctx.keys.taken(KEY_ORDER.place) ? null : (atHand()?.index ?? null)),
          quiet: () => busy() || audio.speaking,
          moment({ kind, suit }, at) {
            if (kind === 'salutes') audio.fileAt(TIN, at, TIN_SOUND);
            else {
              layer.say(suit, t('ui.castle_life.who'), performance.now());
              later(PASS_MS, () => layer.say(suit, t('ui.castle_life.pass'), performance.now()));
            }
          },
        }),
    );

    const refresh = () => {
      const store = find(QUESTS_IN_TALK)?.store;
      const now = store ? castleLookOf(store) : null;
      // A closed log says nothing about what is done.
      if (!now) return;
      const fresh = look !== null && performance.now() - selfAtMs > OLD_NEWS_MS;
      if (look && fresh) {
        for (const id of kindledSince(look, now))
          audio.soundAt('flame_rise', castleHook(`fire_${id}`));
        if (now.table && !look.table) audio.soundAt('burn', castleHook('hearth'));
      }
      look = now;
      layer.setLook(now, fresh);
    };
    const forget = () => {
      visit.cancel();
      soon = [];
      beforeStep = null;
    };
    const interact = (spot: CastleSpot) => visit.interact(spot, performance.now());

    /** The seventh of the grand stairs is a finger higher than the others. */
    const stumble = (nowMs: number) => {
      const self = me.pose();
      const step = castleHook('seventh_step');
      const along = self && Math.abs(self.z - step.z) < STAIRS_M ? self.x - step.x : null;
      const before = beforeStep;
      beforeStep = along;
      if (along === null || before === null || Math.abs(along) > STEP_M) return;
      if (Math.sign(along) === Math.sign(before) || nowMs - trippedMs < TRIP_PAUSE_MS) return;
      trippedMs = nowMs;
      audio.fileAt(BOOT, step, BOOT_SOUND);
      if (saidStep || busy()) return;
      saidStep = true;
      notice('ui.castle.step');
    };

    return {
      picks: {
        owns: (pickId) => PICK_IDS.castle.indexOf(pickId) !== null,
        interact(pickId) {
          const spot = spots[PICK_IDS.castle.indexOf(pickId) ?? -1];
          if (spot && !me.dead && !me.fighting) interact(spot);
        },
      },
      keys: [
        {
          order: KEY_ORDER.place,
          offer() {
            const spot = atHand();
            return spot && { take: () => interact(spot), at: spot, says: SAYS[spot.kind] };
          },
        },
      ],
      otherIntent(kind) {
        if (endsWalk(kind)) visit.cancel();
      },
      selfReady() {
        selfAtMs = performance.now();
        forget();
        stop ??= find(QUESTS_IN_TALK)?.store.subscribe(refresh) ?? null;
        refresh();
      },
      roomChanged: forget,
      died: forget,
      zoneChanged() {
        const { areas, waystones = [] } = zoneGuideOf(guide, me.zoneId);
        const here = areas.some(({ id }) => id === AREA);
        spots = here ? layer.setSights(sightsOf(waystones)) : [];
        if (!look) layer.setLook(BARE_CASTLE, false);
        quarter = null;
      },
      frame(nowMs) {
        if (spots.length === 0) return;
        visit.update(nowMs);
        stumble(nowMs);
        const due = soon.filter(({ atMs }) => atMs <= nowMs);
        if (due.length > 0) {
          soon = soon.filter(({ atMs }) => atMs > nowMs);
          for (const { say } of due) say();
        }
        if (nowMs - lookedMs < LOOK_MS) return;
        lookedMs = nowMs;
        const self = me.pose();
        const bell = castleHook('bell');
        const isNear = self !== null && Math.hypot(self.x - bell.x, self.z - bell.z) < HOURS_M;
        if (isNear && !isLoud) isLoud = audio.loadFiles([TIN, BOOT]);
        const hour = layer.hour();
        const now = hour === null ? null : quarterOf(hour);
        if (isNear && quarter !== null && now !== null && now !== quarter) ringBell();
        quarter = now;
      },
      dispose() {
        stop?.();
        world.removeLayer(layer);
      },
    };
  },
});
