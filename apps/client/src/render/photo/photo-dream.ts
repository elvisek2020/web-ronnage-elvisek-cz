/**
 * V1 (docs/milestones/V1.md §7): crusts, clods and the glow of a dream in photo mode, held still at any moment, without a server and without a content
 * that knows a dream (only `place` and `hem` need one): the layer of the game draws what is laid here. `dream=<what>,…`; the middle is the point the camera looks at.
 */
import type { GroundMarkMessage } from '@ronnage/protocol';
import type { MobSnapshot } from '../../net';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { DREAM_FIGHT_KEYS, fightKindOf } from '../../encounters/fight-kind';
import type { Translate } from '../../i18n/translator';
import { EncounterStage } from '../encounters';
import { CLOD_FALLS_MS, GroundMarks } from '../../fights/ground-marks';
import { setEmber } from '../figures/ember-state';
import { GroundMarksLayer, markLook } from '../ground-marks';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';

/** What may be asked for (`docs/modules/client-photo-mode.md`). */
export const PHOTO_DREAM_THINGS = [
  'crusts',
  'melts',
  'clod',
  'mark',
  'struck',
  'cone',
  'warns',
  'glows',
  'body',
  'fades',
  'place',
  'hem',
] as const;
export type PhotoDreamThing = (typeof PHOTO_DREAM_THINGS)[number];

export interface PhotoDream {
  readonly things: ReadonlySet<PhotoDreamThing>;
  /** 0–1: how far the shore has come, a crust has melted, a clod has fallen, a mark is full, the body has gone out. */
  readonly share: number;
}

export const PHOTO_DREAM_MOB = 'mob.dream_hlaska';
const BODY_ID = 9_100;
const ARENA_M = 13;
/** Long enough that nothing moves on a picture (ms). */
const STILL_MS = 1e6;
/** Where the crusts lie from the middle (m). */
const CRUSTS = [
  [0, 0],
  [-5.6, 2.4],
  [5.4, 4.6],
] as const;
/** `people.fade` of content/visuals/characters.yaml (s). */
const FADES_S = 3.4;

export interface PhotoDreamStage {
  readonly foes: readonly MobSnapshot[];
  readonly foeTime: (nowMs: number) => number;
  readonly layers: readonly WorldLayer[];
  update(frame: LayerFrame): void;
}

export function photoDream(
  { share, things }: PhotoDream,
  at: { readonly x: number; readonly z: number },
  ctx: LayerContext,
  t: Translate,
): PhotoDreamStage {
  const marks = new GroundMarks();
  /** A clod hangs where `share` says. */
  const still = {
    ended: marks.ended,
    all: (nowMs: number) =>
      marks.all(nowMs).map((mark) => {
        if (!mark.crust?.clod) return mark;
        return { ...mark, crust: { ...mark.crust, bornAtMs: nowMs - share * CLOD_FALLS_MS } };
      }),
  };
  const look = markLook();
  const layers: WorldLayer[] = [];
  const guide = bakedEncounterGuide().find((one) => fightKindOf(one) === 'dream');
  if (guide && (things.has('place') || things.has('hem'))) {
    const stage = new EncounterStage(ctx, {
      label: () => t(DREAM_FIGHT_KEYS.start),
      own: () => null,
      atHand: () => null,
      fighters: () => [],
      guardian: () => null,
      calm: true,
    });
    const here = { object: { ...guide.object, ...at }, arena: { ...at, radius: ARENA_M } };
    stage.setEncounters([{ guide: { ...guide, ...here }, index: 0 }]);
    stage.setBowl(guide.id, things.has('hem') ? 'empty' : 'calling', true);
    if (things.has('hem')) stage.setArena(guide.id, share);
    layers.push(stage);
  }
  if (look)
    layers.push(
      new GroundMarksLayer(ctx, look, still, {
        classColor: () => undefined,
        arenaOf: () => ({ ...at, radius: ARENA_M }),
      }),
    );
  const startMs = performance.now();
  let id = 0;
  const lay = (dx: number, dz: number, over: Partial<GroundMarkMessage>, nowMs = startMs) =>
    marks.put(
      {
        ...{ id: ++id, source: BODY_ID, skillId: 'skill.dream_fall', side: 'mob', heading: 0 },
        ...{ x: at.x + dx, z: at.z + dz, shape: { kind: 'circle', r: 3 } },
        ...{ remainingMs: STILL_MS * (1 - share), totalMs: STILL_MS, ...over },
      },
      nowMs,
      { roundTripMs: 0, selfId: null },
    );
  // Seconds before the picture: whatever came then lies there quietly.
  const longAgo = startMs - 60_000;
  const crust = { remainingMs: STILL_MS, crust: {} } as const;
  if (things.has('crusts')) for (const [dx, dz] of CRUSTS) lay(dx, dz, crust, longAgo);
  if (things.has('melts')) {
    const carriesMs = STILL_MS * (1 - share);
    lay(0, 0, { crust: { carriesMs }, remainingMs: STILL_MS }, startMs);
  }
  if (things.has('mark')) lay(4.6, -3.4, {});
  // On the crust in the middle: it says „leave“ all the same.
  if (things.has('struck')) lay(0.8, 0.6, {});
  if (things.has('cone'))
    lay(0, -9, { shape: { kind: 'cone', r: 9, deg: 80 }, heading: 0.2, crust: undefined } as never);
  if (things.has('clod')) lay(-4, -3.6, { ...crust, crust: { clod: true } });
  const flood = { shape: { kind: 'flood', r: 30 } } as const;
  if (things.has('warns')) lay(0, -4, flood);
  if (things.has('glows'))
    lay(0, -4, { ...flood, hazard: 'ember', remainingMs: STILL_MS }, longAgo);
  // By itself it stands in the middle, for a picture from near by.
  const backM = [...things].every((thing) => thing === 'body' || thing === 'fades') ? 0 : 5;
  const foe: MobSnapshot = {
    ...{ id: BODY_ID, templateId: PHOTO_DREAM_MOB, nameKey: `${PHOTO_DREAM_MOB}.name`, level: 20 },
    ...{ model: 'fox', color: '#2a2422', scale: 1.3, x: at.x, z: at.z - backM, heading: 0.35 },
    ...{ moving: false, hpPct: 60, dead: false, aggressive: true, targetId: 1, rare: false },
    ...{ casting: '', castMs: 0, eventMob: false },
  };
  const fades = things.has('fades');
  const foes = things.has('body') || fades ? [foe, ...(fades ? [{ ...foe, dead: true }] : [])] : [];
  return {
    foes,
    foeTime: (nowMs) =>
      fades ? startMs + Math.min(nowMs - startMs, share * FADES_S * 1000) : nowMs,
    layers,
    update(frame) {
      setEmber(BODY_ID, { heat: 0.4 });
      for (const layer of layers) layer.update(frame);
    },
  };
}
