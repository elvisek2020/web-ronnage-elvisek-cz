/**
 * HN, PV1 (docs/milestones/HN-PV1.md §11): the two trials in photo mode, held still at any moment, without a server: both places before anybody comes, Nikdo and the stag, the
 * lamps with their rings and ropes, the halberds and the marks. `trial=<what>,…`; everything stands where the content has it on the top of Hláska.
 */
import type { GroundMarkMessage } from '@ronnage/protocol';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { NO_RULES, type TrialNow } from '../../encounters/encounter-store';
import { TRIAL_FIGHT_KEYS, fightKindOf } from '../../encounters/fight-kind';
import { TRIAL_LOOKS, WALL_SKILL, type TrialBody } from '../../encounters/trial-mobs';
import { GroundMarks } from '../../fights/ground-marks';
import type { Translate } from '../../i18n/translator';
import type { MobSnapshot } from '../../net';
import { EncounterStage } from '../encounters';
import { setEmber } from '../figures/ember-state';
import { setSkin } from '../figures/skin-state';
import { GroundMarksLayer, markLook } from '../ground-marks';
import { TrialStage } from '../trials';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';

/** What may be asked for (`docs/modules/client-photo-mode.md`). */
export const PHOTO_TRIAL_THINGS = [
  'places',
  'armour',
  'stag',
  'open',
  'listens',
  'kneels',
  'bare',
  'ends',
  'lamps',
  'under',
  'falls',
  'rises',
  'slips',
  'halberds',
  'struck',
  'sweep',
  'hem',
] as const;
export type PhotoTrialThing = (typeof PHOTO_TRIAL_THINGS)[number];

export interface PhotoTrial {
  readonly things: ReadonlySet<PhotoTrialThing>;
  /** 0-1: how far a lamp has fallen or risen, how full a mark is, how far the body is gone. */
  readonly share: number;
}

const BODY_ID = 9_200;
const STILL_MS = 1e6;
/** The server keeps whoever is beaten so long (s). */
const CORPSE_S = 4;

export interface PhotoTrialStage {
  readonly foes: readonly MobSnapshot[];
  readonly foeTime: (nowMs: number) => number;
  readonly layers: readonly WorldLayer[];
  update(frame: LayerFrame): void;
}

export function photoTrial(
  { share, things }: PhotoTrial,
  at: { readonly x: number; readonly z: number },
  ctx: LayerContext,
  t: Translate,
): PhotoTrialStage {
  const guide = bakedEncounterGuide();
  const ofKind = (kind: TrialBody) => guide.find((one) => fightKindOf(one) === kind);
  const startMs = performance.now();
  const layers: WorldLayer[] = [];
  const kind: TrialBody = things.has('stag') ? 'stag' : 'armour';
  const own = ofKind(kind);
  const has = (...some: PhotoTrialThing[]) => some.some((thing) => things.has(thing));

  if (has('places', 'hem')) {
    const stage = new EncounterStage(ctx, {
      label: (one) => t(TRIAL_FIGHT_KEYS[fightKindOf(one) === 'stag' ? 'stag' : 'armour'].start),
      own: () => null,
      atHand: () => null,
      fighters: () => [],
      guardian: () => null,
      calm: true,
    });
    const both = guide.flatMap((one, index) =>
      ['armour', 'stag'].includes(fightKindOf(one)) ? [{ guide: one, index }] : [],
    );
    stage.setEncounters(both);
    for (const one of both) stage.setBowl(one.guide.id, has('places') ? 'calling' : 'empty', true);
    if (has('hem') && own) stage.setArena(own.id, 0.5);
    layers.push(stage);
  }

  const look = TRIAL_LOOKS[kind];
  const foe: MobSnapshot = {
    ...{ id: BODY_ID, templateId: look.mob, nameKey: `${look.mob}.name`, level: 20 },
    ...{ model: look.model, color: look.color, scale: look.scale, ...at, heading: 0.35 },
    ...{ moving: false, hpPct: 60, dead: false, aggressive: true, targetId: 1, rare: false },
    ...{ casting: '', castMs: 0, eventMob: false },
  };
  const ends = has('ends');
  const foes = has('armour', 'stag') ? [foe, ...(ends ? [{ ...foe, dead: true }] : [])] : [];

  const rules = (nowMs: number): TrialNow => ({
    ...NO_RULES,
    drops: (own?.drops?.places ?? []).map((_, i) =>
      i === 0 && has('falls')
        ? { downAtMs: nowMs + 600 * (1 - share), readyAtMs: nowMs + 20_000 }
        : i === 0 && has('rises')
          ? { downAtMs: null, readyAtMs: nowMs + 19_400 * (1 - share) }
          : { downAtMs: null, readyAtMs: 0 },
    ),
    slippedUntilMs: has('slips') ? nowMs + 3000 : 0,
  });
  const [first] = own?.drops?.places ?? [];
  if (own && has('lamps', 'halberds', 'struck')) {
    const row = (id: number, z: number) => ({
      ...{ id, x: 732, z, heading: Math.PI / 2, len: 28 },
      bornAtMs: startMs - 60_000,
      struckAtMs: has('struck') ? performance.now() - 200 : null,
    });
    const stage = new TrialStage(ctx, {
      label: t('ui.trials.rope.pull'),
      rules: () => (has('lamps') ? rules(performance.now()) : null),
      // Beside the middle: the lamp has to come down on him all the same.
      creature: () => (has('under') && first ? { x: first.x + 1.4, z: first.z - 1 } : null),
      atHand: () => null,
      pulled: () => null,
      barred: () => false,
      halberds: () => (has('halberds', 'struck') ? [row(1, 590.5), row(2, 604.5)] : []),
      calm: true,
    });
    stage.setFight(own);
    layers.push(stage);
  }
  const marks = new GroundMarks();
  const markStyle = markLook();
  if (markStyle && own) {
    layers.push(
      new GroundMarksLayer(ctx, markStyle, marks, {
        classColor: () => undefined,
        arenaOf: () => own.arena,
        fromWall: (skillId) => skillId === WALL_SKILL,
        calm: true,
      }),
    );
    let id = 0;
    const lay = (skillId: string, over: Partial<GroundMarkMessage>) =>
      marks.put(
        {
          ...{ id: ++id, source: BODY_ID, skillId, side: 'mob', heading: 0.35, ...at },
          ...{ shape: { kind: 'circle', r: 3 }, totalMs: STILL_MS },
          ...{ remainingMs: STILL_MS * (1 - share), ...over },
        },
        startMs,
        { roundTripMs: 0, selfId: null },
      );
    if (has('sweep'))
      if (kind === 'armour') lay('skill.nobody_sweep', { shape: { kind: 'cone', r: 7, deg: 110 } });
      else lay('skill.stag_antlers', { shape: { kind: 'cone', r: 8, deg: 100 } });
    if (has('halberds'))
      for (const z of [590.5, 604.5])
        lay('skill.nobody_halberds', {
          ...{ x: 732, z, heading: Math.PI / 2 },
          shape: { kind: 'line', len: 28, w: 8 },
        });
  }
  return {
    foes,
    foeTime: (nowMs) =>
      ends ? startMs + Math.min(nowMs - startMs, share * CORPSE_S * 1000) : nowMs,
    layers,
    update(frame) {
      const { nowMs } = frame;
      setEmber(BODY_ID, { heat: 0.5, kneelsUntilMs: has('kneels') ? nowMs + 1000 : 0 });
      setSkin(BODY_ID, {
        openUntilMs: has('open') ? nowMs + 9_000 : 0,
        listens: has('listens'),
        bare: has('bare') ? { sinceMs: startMs + 5_000 } : null,
      });
      for (const layer of layers) layer.update(frame);
    },
  };
}
