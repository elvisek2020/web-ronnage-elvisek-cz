/**
 * R2.4 (ADR 0090, docs/modules/encounters.md): what always holds for fights that belong to one character. State between ticks: one fresh
 * set per run. Only the public sim API and events.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  AoiObserver,
  autoAttackTargetOf,
  castingOf,
  companionsOut,
  Dead,
  EncounterRun,
  GroundMark,
  HazardCrust,
  HazardPatch,
  mayMeet,
  Private,
  visibleTo,
  type EntityId,
} from '@ronnage/sim';
import type { Invariant } from './index';

const listed = (offenders: readonly string[]): string | null =>
  offenders.length === 0 ? null : offenders.slice(0, 5).join('; ');

/**
 * `private_has_encounter`: whatever is private is a creature with its fight, or a mark or a patch of one whose fight goes on. A
 * tick after the end nothing is left but a corpse.
 */
function privateHasEncounter(): Invariant {
  let endedBefore = new Set<EntityId>();
  return {
    id: 'private_has_encounter',
    check({ world }) {
      const offenders: string[] = [];
      const ended = new Set<EntityId>();
      // D2: somebody who goes along with a player is private to him as well.
      const companions = new Set(companionsOut(world).map(({ entity }) => entity));
      for (const entity of world.query(Private)) {
        if (companions.has(entity)) continue;
        const mark =
          world.get(entity, GroundMark) ??
          world.get(entity, HazardPatch) ??
          world.get(entity, HazardCrust);
        const creature = mark?.source ?? entity;
        const run = world.exists(creature) ? world.get(creature, EncounterRun) : undefined;
        if (!run) {
          offenders.push(`#${entity} belongs to no fight`);
        } else if (run.result !== null) {
          if (mark) offenders.push(`#${entity} is left of the fight of #${creature}`);
          else if (!world.has(entity, Dead)) {
            ended.add(entity);
            if (endedBefore.has(entity)) offenders.push(`#${entity} stays after ${run.result}`);
          }
        }
      }
      endedBefore = ended;
      return listed(offenders);
    },
  };
}

/** `private_unseen`: nobody has a private entity in sight that belongs to somebody else. */
function privateUnseen(): Invariant {
  return {
    id: 'private_unseen',
    check({ world }) {
      const hidden = world.query(Private);
      if (hidden.length === 0) return null;
      const offenders: string[] = [];
      for (const observer of world.query(AoiObserver)) {
        const seen = new Set(visibleTo(world, observer));
        for (const entity of hidden) {
          if (seen.has(entity) && !mayMeet(world, observer, entity))
            offenders.push(`#${observer} sees #${entity}`);
        }
      }
      return listed(offenders);
    },
  };
}

/** `encounter_bounded`: one fight a character, at most `max_running` of a kind, a phase never falls, one end each. */
function encounterBounded(content: ContentBundle): Invariant {
  const phases = new Map<EntityId, number>();
  const ended = new Set<EntityId>();
  return {
    id: 'encounter_bounded',
    check({ world }, report) {
      const offenders: string[] = [];
      const fighters = new Set<EntityId>();
      const running = new Map<string, number>();
      for (const mob of phases.keys()) if (!world.exists(mob)) phases.delete(mob);
      for (const mob of world.query(EncounterRun)) {
        const { encounterId, fighter, phase, result } = world.require(mob, EncounterRun);
        if (phase < (phases.get(mob) ?? 0)) offenders.push(`#${mob} fell back to phase ${phase}`);
        phases.set(mob, phase);
        if (result !== null) continue;
        if (fighters.has(fighter)) offenders.push(`#${fighter} has two fights`);
        fighters.add(fighter);
        const count = (running.get(encounterId) ?? 0) + 1;
        running.set(encounterId, count);
        const { max_running = 0 } = content.encounters?.[encounterId] ?? {};
        if (count > max_running) offenders.push(`${count} fights of ${encounterId} at once`);
      }
      for (const { type, payload } of report.events) {
        if (type !== 'encounters.ended') continue;
        if (ended.has(payload.mob)) offenders.push(`the fight of #${payload.mob} ended twice`);
        ended.add(payload.mob);
      }
      return listed(offenders);
    },
  };
}

/**
 * `crusts_bounded` (V1, ADR 0096): of the crusts of one creature no more lie there than its blows may leave, at most two clods with them, only
 * while a flood is announced or glows; none is over, and what melts melts within the glow.
 */
function crustsBounded(content: ContentBundle): Invariant {
  const most = Math.max(
    0,
    ...Object.values(content.skills).map(({ ground }) => ground?.hardens?.most ?? 0),
  );
  return {
    id: 'crusts_bounded',
    check({ world }, { nowMs }) {
      const offenders: string[] = [];
      const bySource = new Map<EntityId, { own: number; clods: number }>();
      for (const crust of world.query(HazardCrust)) {
        const { source, untilMs, crumblesMs, carries, clod } = world.require(crust, HazardCrust);
        const count = bySource.get(source) ?? { own: 0, clods: 0 };
        count[clod ? 'clods' : 'own'] += 1;
        bySource.set(source, count);
        if (untilMs <= nowMs) offenders.push(`#${crust} is over since ${untilMs}`);
        if (carries && untilMs > carries.sinceMs + carries.ms) offenders.push(`#${crust} lasts`);
        if (!carries && untilMs < crumblesMs) offenders.push(`#${crust} goes too soon`);
      }
      const floods = new Set(
        [
          ...world.query(GroundMark).map((id) => world.require(id, GroundMark)),
          ...world.query(HazardPatch).map((id) => world.require(id, HazardPatch)),
        ].flatMap(({ glow, source }) => (glow ? [source] : [])),
      );
      for (const [source, { own, clods }] of bySource) {
        if (own > most) offenders.push(`${own} crusts of #${source}`);
        if (clods > 2) offenders.push(`${clods} clods of #${source}`);
        if (clods > 0 && !floods.has(source)) offenders.push(`clods of #${source} without a flood`);
      }
      return listed(offenders);
    },
  };
}

/**
 * `encounter_rules` (HN, PV1, ADR 0103): no more draughts go down than the fight allows; while the creature listens (or it grows quiet) nothing of it lies on the
 * ground and it neither casts nor strikes; while marks come out of the walls it casts none of its own.
 */
function encounterRules(content: ContentBundle): Invariant {
  return {
    id: 'encounter_rules',
    check({ world }) {
      const offenders: string[] = [];
      for (const mob of world.query(EncounterRun)) {
        const { drunk, encounterId, result, silence } = world.require(mob, EncounterRun);
        if (result !== null) continue;
        const { draughts } = content.encounters?.[encounterId] ?? {};
        if (draughts !== undefined && drunk > draughts)
          offenders.push(`${drunk} draughts in the fight of #${mob}`);
        const own = world
          .query(GroundMark)
          .map((id) => world.require(id, GroundMark))
          .filter(({ source }) => source === mob);
        const casts = castingOf(world, mob) !== null;
        if (silence && (casts || own.length > 0 || autoAttackTargetOf(world, mob) !== null))
          offenders.push(`#${mob} strikes in a silence`);
        if (casts && own.some(({ loose }) => loose))
          offenders.push(`#${mob} casts beside its walls`);
      }
      return listed(offenders);
    },
  };
}

/** Fresh instances of the encounter invariants. */
export function createEncounterInvariants(content: ContentBundle): Invariant[] {
  return [
    privateHasEncounter(),
    privateUnseen(),
    encounterBounded(content),
    crustsBounded(content),
    encounterRules(content),
  ];
}
