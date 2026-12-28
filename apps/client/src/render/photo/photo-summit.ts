/**
 * R2.4 (docs/modules/client-photo-mode.md): the arches, the bowl, the guardian and his marks in photo mode, held still at any moment, without a
 * server. Everything is drawn by the layers of the game; only what the server would say is pretended here.
 */
import type { MobSnapshot } from '../../net';
import type { EncounterGuide } from '@ronnage/content-schema';
import { bakedEncounterGuide } from '../../encounters/encounter-guide';
import { fightKindOf } from '../../encounters/fight-kind';
import { GroundMarks } from '../../fights/ground-marks';
import type { Translate } from '../../i18n/translator';
import { portalsNow, type PortalLook } from '../../portals/portal-look';
import { bakedSkillCatalog, skillOf } from '../../skills/catalog';
import { bakedWorldGuide, zoneGuideOf } from '../../world-guide';
import { EncounterStage, type BowlLook } from '../encounters';
import { setEmber } from '../figures/ember-state';
import { GroundMarksLayer, markLook } from '../ground-marks';
import { PortalGates } from '../portals';
import type { LayerContext, LayerFrame, WorldLayer } from '../world-layer';

export interface PhotoSummit {
  readonly portal: PortalLook | null;
  readonly bowl: BowlLook | null;
  readonly guardian: 'stands' | 'rises' | 'kneels' | 'fades' | null;
  /** 0–1: how far he has risen or gone out, how full the mark is, how far somebody is through the arch. */
  readonly share: number;
  /** 0–1: his embers, 1 = the last phase. */
  readonly heat: number;
  readonly mark: 'spark' | 'sweep' | 'beam' | 'cinder' | 'breath' | null;
  /** The hem of the arena, and the shimmer round the figure. */
  readonly arena: boolean;
  readonly shimmer: boolean;
}

const GUARDIAN_ID = 9_000;
const FIGHTER_ID = 1;
/** So long he goes out, and comes out of the fire (s; content/visuals/characters.yaml `people.fade`). */
const FADES_S = 3.4;
const RISES_S = 2.6;
/** The safe place of the last breath from the middle of the arena (m). */
const SAFE_AT = { x: 5, z: 4 } as const;

export interface PhotoSummitStage {
  readonly foes: readonly MobSnapshot[];
  /** The time the foes live in: he stays where `share` says. */
  readonly foeTime: (nowMs: number) => number;
  readonly layers: readonly WorldLayer[];
  update(frame: LayerFrame): void;
}

/** The fight at the fire bowl: a zone has other fights too, and their order in the guide says nothing. */
export const summitFight = (
  guide: readonly EncounterGuide[],
  zoneId: string,
): EncounterGuide | undefined =>
  guide.find((one) => one.zone === zoneId && fightKindOf(one) === 'fire');

/** Null = the address asks for nothing of it. */
export function photoSummit(
  summit: PhotoSummit,
  zoneId: string,
  figure: { readonly x: number; readonly z: number } | null,
  ctx: LayerContext,
  t: Translate,
): PhotoSummitStage | null {
  const guide = bakedEncounterGuide();
  const own = summitFight(guide, zoneId);
  const portals = zoneGuideOf(bakedWorldGuide(), zoneId).portals ?? [];
  const { arena, bowl, guardian, heat, mark, portal, share, shimmer } = summit;
  const layers: WorldLayer[] = [];
  if (portal) {
    const gates = new PortalGates(ctx, {
      label: ({ nameKey }) => t(nameKey),
      atHand: () => null,
      quiet: () => false,
      going: () => (share < 1 && portal === 'open' ? { index: 0, share } : null),
      calm: false,
    });
    gates.setPortals(
      portalsNow(portals, null).map((one) => ({ ...one, look: portal })),
      true,
    );
    layers.push(gates);
  }
  const foes: MobSnapshot[] = [];
  const startMs = performance.now();
  if (own && (bowl || arena || shimmer || guardian)) {
    const stage = new EncounterStage(ctx, {
      label: () => '',
      own: () => null,
      atHand: () => null,
      fighters: () => (shimmer && figure ? [{ id: FIGHTER_ID, ...figure }] : []),
      guardian: () =>
        guardian === 'stands' || guardian === 'kneels'
          ? { id: GUARDIAN_ID, x: own.arena.x, z: own.arena.z - 5 }
          : null,
      calm: false,
    });
    stage.setEncounters([{ guide: own, index: guide.indexOf(own) }]);
    stage.setBowl(own.id, bowl ?? 'low', true);
    if (arena) stage.setArena(own.id);
    layers.push(stage);
  }
  const at = own && { x: own.arena.x, z: own.arena.z - 5 };
  if (at && guardian) {
    const foe: MobSnapshot = {
      ...{ id: GUARDIAN_ID, templateId: own.mob, nameKey: `${own.mob}.name`, level: 20 },
      ...{ model: 'person', color: '#2b3a40', scale: 1.08, ...at, heading: 0, moving: false },
      ...{ hpPct: 60, dead: false, aggressive: true, targetId: FIGHTER_ID, rare: false },
      ...{ casting: '', castMs: 0, eventMob: false },
    };
    foes.push(foe);
    if (guardian === 'fades') foes.push({ ...foe, dead: true });
  }
  const marks = new GroundMarks();
  const look = markLook();
  if (own && at && mark && look) {
    const skillId = `skill.kept_${mark}`;
    const shape = skillOf(bakedSkillCatalog(), skillId)?.ground?.shape;
    const target = figure ?? { x: own.arena.x, z: own.arena.z + 4 };
    const place =
      mark === 'breath'
        ? { x: own.arena.x + SAFE_AT.x, z: own.arena.z + SAFE_AT.z }
        : mark === 'spark' || mark === 'cinder'
          ? target
          : at;
    layers.push(
      new GroundMarksLayer(ctx, look, marks, {
        classColor: () => undefined,
        arenaOf: () => own.arena,
        calm: true,
      }),
    );
    if (shape) {
      const heading = Math.atan2(target.x - at.x, target.z - at.z);
      const lie = (nowMs: number) =>
        marks.put(
          {
            ...{ id: 1, source: GUARDIAN_ID, skillId, side: 'mob' as const, shape, ...place },
            ...{ heading, remainingMs: 1e6 * (1 - share), totalMs: 1e6 },
          },
          nowMs,
          { roundTripMs: 0, selfId: null },
        );
      lie(startMs);
    }
  }
  const foeTime = (nowMs: number): number => {
    if (guardian === 'fades') return startMs + Math.min(nowMs - startMs, share * FADES_S * 1000);
    return nowMs;
  };
  return {
    foes,
    foeTime,
    layers,
    update(frame) {
      const { nowMs } = frame;
      setEmber(GUARDIAN_ID, {
        heat,
        risesAtMs: guardian === 'rises' ? nowMs - share * RISES_S * 1000 : null,
        kneelsUntilMs: guardian === 'kneels' ? nowMs + 1000 : 0,
      });
      for (const layer of layers) layer.update(frame);
    },
  };
}
