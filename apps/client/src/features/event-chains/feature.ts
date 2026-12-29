/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): the step of a chain of events in the world: its fires, how they are put out, marks on
 * the maps, the air afterwards and three sounds. The banner and the reward are `features/events`, which owns the messages; here
 * only its store is followed. A content without chains: nothing is made and nothing listens.
 */
import { bakedEventGuide, aftermathGuideOf } from '../../events/event-guide';
import type { EventEntry } from '../../events/event-store';
import { stepNow, type StepFire, type StepNow } from '../../events/step-now';
import { defineClientFeature } from '../../host/context';
import { endsWalk } from '../../host/intents';
import { KEY_ORDER } from '../../host/parts';
import { on } from '../../host/messages';
import { Signal } from '../../host/signal';
import { PEOPLE } from '../../host/tokens';
import { QuestUseIntent, type UsePoint } from '../../input/quest-use-intent';
import { toQuestUseState } from '../../net/quest-messages';
import type { Air } from '../../render/atmosphere';
import { EventFires, FIRE_LABEL_M } from '../../render/event-fires';
import { PICK_IDS } from '../../render/pick-ids';
import { EVENT_CHAIN_KEYS, EVENT_LAMP_KEYS } from '../../ui/event-banner-model';
import { eventPlacesOf } from '../../ui/nav/event-places';
import { EVENTS } from '../events/public';
import { QUESTS_IN_TALK } from '../npc/public';
import { TIDE } from '../tide/public';
import { EVENT_WORK } from './public';

/** Whoever is this near the ground of a step hears it (m); farther away the words and the banner have to do. */
const HEARD_M = 220;
/** What the room tells right after `self` went on before the character came (ms). */
const OLD_NEWS_MS = 2_500;

export const eventChainsFeature = defineClientFeature({
  id: 'event-chains',
  after: ['events', 'npc', 'quests'],
  create({ audio, find, me, nav, provide, send, t, use, walk, world }) {
    const guide = bakedEventGuide();
    if (guide.length === 0) return {};
    const events = use(EVENTS);
    const people = use(PEOPLE);
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let now: StepNow | null = null;
    let entry: EventEntry | null = null;
    let selfAtMs = Number.NEGATIVE_INFINITY;
    /** The object of the work that goes on, whoever it belongs to: after `self` it may be told before the step is. */
    let using: string | null = null;
    /** The character puts out a fire of this step. */
    const working = () => using !== null && using === now?.step.object?.id;
    /** P5: lamps that went out, to be lit again. */
    const isLamps = () => now?.step.lights === true;
    let intent = new QuestUseIntent(0);

    const isOld = () => performance.now() - selfAtMs < OLD_NEWS_MS;
    const near = (radiusM: number): StepFire | null => {
      const self = me.pose();
      if (!self || !now?.running || !now.mine || using !== null) return null;
      let best: StepFire | null = null;
      let bestM = radiusM;
      for (const fire of now.fires) {
        const metres = Math.hypot(fire.x - self.x, fire.z - self.z);
        if (!fire.burns || metres > bestM) continue;
        best = fire;
        bestM = metres;
      }
      return best;
    };
    const keyFree = () => !me.dead && world?.questKeyFree() === true;
    const reach = () => now?.step.object?.use_radius_m ?? 0;
    const atHand = () => (keyFree() ? near(reach()) : null);
    // In a fight the key does not lead away from it: only the fire the character stands at answers („first the guards“).
    const inSight = () => (keyFree() && !me.fighting ? near(FIRE_LABEL_M) : null);

    const layer =
      world?.addLayer(
        (ctx) =>
          new EventFires(ctx, {
            label: t(EVENT_CHAIN_KEYS.fire),
            lampLabel: t(EVENT_LAMP_KEYS.lamp),
            atHand: () => atHand()?.index ?? null,
            busy: working,
            calm,
          }),
      ) ?? null;
    const freePeople = people.addThingAtHand(() => working() || atHand() !== null);
    const doused = new Signal<[]>();
    provide(EVENT_WORK, {
      doused: doused.on,
      label: () =>
        working() ? t(isLamps() ? EVENT_LAMP_KEYS.lighting : EVENT_CHAIN_KEYS.dousing) : '',
    });

    const pointOf = ({ index, x, z }: StepFire): UsePoint | null => {
      const objectId = now?.step.object?.id;
      return objectId === undefined ? null : { objectId, index, x, z };
    };
    const douse = (point: UsePoint) => {
      if (send('quest_use', { objectId: point.objectId })) intent.sent(performance.now());
    };
    /** Like an object of a quest: at hand it is put out, farther away the character walks there first. */
    const interact = (fire: StepFire) => {
      const self = me.pose();
      const point = pointOf(fire);
      if (!self || !point || using !== null) return;
      const plan = intent.plan(point, self, performance.now());
      if (plan === 'use') douse(point);
      // The walk is an own intent like any other and forgets the one before it, so this one comes after.
      else if (plan === 'walk' && walk.to(point.x, point.z)) intent.walk(point);
    };
    const offer = (fire: StepFire | null) => fire && { take: () => interact(fire), at: fire };
    /** While it is put out one more press is no wish for loot or a word: it does nothing. */
    const goesOn = () => (working() && keyFree() ? { take: () => undefined } : null);

    const heardHere = ({ step: { place } }: StepNow) => {
      const self = me.pose();
      return (
        self !== null && Math.hypot(self.x - place.x, self.z - place.z) - place.radius <= HEARD_M
      );
    };
    /** What changed since the last state, for the ear and at the fires. */
    const tell = (before: StepNow | null, last: EventEntry | null) => {
      if (!now?.mine || isOld()) return;
      const sameStep = before?.chain.id === now.chain.id && before.step.id === now.step.id;
      if (!heardHere(now)) return;
      const { phase, threat } = entry?.state ?? {};
      if (phase === 'announced' && (!sameStep || last?.state.phase !== 'announced'))
        audio.soundAt('bell', null);
      if (threat?.remainingMs !== undefined && last?.state.threat?.remainingMs === undefined)
        audio.soundAt('mark_warn', null);
      if (phase === 'success' && last?.state.phase === 'running' && events.chainProgress)
        audio.ui('quest_progress');
    };
    /** A fire that was burning a moment ago is out: steam and soot, for everybody who sees it. */
    const showOut = (before: StepNow | null) => {
      if (!now || before?.step.id !== now.step.id || isOld()) return;
      for (const { burns, index, x, z } of now.fires) {
        if (burns || !before.fires[index]?.burns) continue;
        world?.showMomentAt(isLamps() ? 'skill.landlord_close' : 'smoke_out', x, z);
        audio.soundAt(isLamps() ? 'gate_wake' : 'smoke', { x, z });
      }
    };
    const showMaps = () =>
      nav.setEvents(
        eventPlacesOf(now, {
          step: ({ chain, step }) =>
            t(EVENT_CHAIN_KEYS.marker, { event: t(chain.nameKey), step: t(step.nameKey) }),
          fire: t(isLamps() ? EVENT_LAMP_KEYS.markerLamp : EVENT_CHAIN_KEYS.markerFire),
        }),
      );

    let placeKey = '';
    const refresh = () => {
      const [before, last] = [now, entry];
      entry = events.chain;
      now = stepNow(entry, guide, me);
      if (now === null && before === null) return;
      if (before?.step !== now?.step) intent = new QuestUseIntent(reach());
      // Another one was quicker, or the step is lost: nobody runs to a fire there is nothing to do at.
      const { target } = intent;
      if (target && !(now?.running && now.fires[target.index]?.burns)) intent.cancel();
      layer?.setStep(now, isOld());
      showMaps();
      tell(before, last);
      showOut(before);
      const { chain, open, step } = now ?? {};
      const key = open ? `${chain?.id}:${step?.id}` : '';
      if (key === placeKey) return;
      placeKey = key;
      // The boat that waits for the water is worth guarding: one sees what is on board.
      find(TIDE)?.loadBoat?.(open && step?.kind === 'defend' ? step.place : null);
      find(QUESTS_IN_TALK)?.store.setEventPlace((eventId) =>
        now?.open && now.chain.id === eventId ? now.step.place : null,
      );
    };

    /** The air is there at once for whoever comes while it lasts, else it changes slowly. */
    const breathe = () => {
      const airs = events.aftermaths.flatMap(({ chainId, id }): Air[] => {
        const after = aftermathGuideOf(guide, chainId, id);
        const chain = guide.find((one) => one.id === chainId);
        return after && chain?.zone === me.zoneId ? [after] : [];
      });
      layer?.setAir(airs, isOld());
      find(TIDE)?.warnSooner?.(
        Math.max(
          0,
          ...events.aftermaths.map(
            ({ chainId, id }) => aftermathGuideOf(guide, chainId, id)?.warningMoreMs ?? 0,
          ),
        ),
      );
    };

    const stop = events.subscribe((change) => {
      if (change.type === 'state' && change.kind === 'chain') refresh();
      if (change.type === 'aftermath') breathe();
      if (change.type !== 'reset') return;
      refresh();
      breathe();
    });
    const forget = () => {
      using = null;
      intent.cancel();
    };

    return {
      messages: {
        // The core has read it first: the bar of the channel and the light round the figure are there.
        quest_use_state: on(toQuestUseState, ({ objectId, reason }) => {
          const isOut = objectId === null && reason === 'done' && working() && !isLamps();
          using = objectId;
          if (isOut) doused.emit();
          if (objectId !== null) intent.cancel();
          const self = me.pose();
          if (!working() || !self || !now) return;
          // The server takes the nearest open one; the figure looks at it.
          const [fire] = now.fires
            .filter(({ burns }) => burns)
            .sort(
              (a, b) =>
                Math.hypot(a.x - self.x, a.z - self.z) - Math.hypot(b.x - self.x, b.z - self.z),
            );
          world?.setUsing(true, fire ?? null);
        }),
      },
      picks: {
        owns: (pickId) => PICK_IDS.eventFire.indexOf(pickId) !== null,
        interact(pickId) {
          const fire = now?.fires[PICK_IDS.eventFire.indexOf(pickId) ?? -1];
          if (fire?.burns && now?.running && now.mine) interact(fire);
        },
      },
      keys: [
        { order: KEY_ORDER.object, offer: () => goesOn() ?? offer(atHand()) },
        { order: KEY_ORDER.in_sight, offer: () => offer(inSight()) },
      ],
      otherIntent(kind) {
        if (endsWalk(kind)) intent.cancel();
      },
      selfReady() {
        selfAtMs = performance.now();
        forget();
      },
      roomChanged() {
        forget();
        refresh();
        breathe();
      },
      zoneChanged() {
        refresh();
        breathe();
      },
      died: forget,
      levelChanged: refresh,
      frame(nowMs) {
        const self = using === null && !me.dead ? me.pose() : null;
        const point = self && intent.arrived(self, nowMs);
        if (point) douse(point);
      },
      dispose() {
        stop();
        freePeople();
        if (layer) world?.removeLayer(layer);
      },
    };
  },
});
