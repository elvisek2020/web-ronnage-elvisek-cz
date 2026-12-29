/**
 * What happens in the game → which look of content/visuals/effects.yaml plays (docs/modules/client-effects.md). It only shows
 * what the server said; `WorldView` and the feature `effects` tell it. The stage draws, the numbers live in the YAML.
 */
import type { EffectsVisuals, FxMoment, FxNamedMoment } from '@ronnage/content-schema';
import type { EffectsMessage } from '@ronnage/protocol';
import type { SignedBlow, SignedEffect } from '../../answers/rule-signs';
import type { Color } from 'three';
import { type Scene } from 'three';
import type { RenderQuality } from '../render-quality';
import { FxStage, type Body, type BodyOf } from './fx-stage';
import { Looks, type SkillPart } from './looks';
import { setThrow, type Thrown } from './pebble';

/** An effect younger than this has just begun: the list comes again whenever anything in it changes (ms). */
const FRESH_MS = 700;
/** Effects of one bearer that show while they last. */
const MAX_AURAS = 2;
/** The celebration of a quest, then the level it brought (`level_up` arrives just before `quest_completed`). */
const CELEBRATION_MS = 1_150;
const SECOND_RING_MS = 180;
/** So long a level waits whether a quest brought it. */
const SAME_MOMENT_MS = 250;
/** A drop this near a death this fresh fell from it; others were lying there when the character came. */
const FELL_M = 8;
const FELL_MS = 3_000;
const MAX_DEATHS = 8;
const MAX_LEVELS = 8;
/** Who took a drop stands this near it. */
const TOOK_M = 4.5;
/** It rises into the hand, it is not shot there. */
const PICKUP_S = 0.3;
/** D2: a pebble is slow enough to be seen on its way. */
const PEBBLE_S = 0.3;
/** K1: a bun is thrown underhand, to be caught. */
const FOOD_S = 0.45;
/** An arrival is played this long after it at the latest: the veil goes first (ms). */
const ARRIVE_WAIT_MS = 6_000;

const keyOfCast = (id: number) => `cast:${id}`;
const keyOfRoot = (id: number) => `root:${id}`;
const keyOfAura = (id: number, skillId: string) => `aura:${id}:${skillId}`;
const keyOfLight = (id: number) => `lit:${id}`;
const TRAVEL_KEY = 'travel';
const STONE_KEY = 'travel:stone';

/** The look of whoever staggers (content/visuals/effects.yaml), for a stagger that is not the work of its skill alone (P6). */
export const DAZED = 'dazed';

/** Whether the effect began just now (and is not only told again). Pure. */
export function justBegan({ remainingMs, totalMs }: { remainingMs: number; totalMs: number }) {
  return totalMs - remainingMs < FRESH_MS;
}

/** What the picture needs to know of the world. */
export interface ActionWorld {
  readonly bodyOf: BodyOf;
  readonly heightAt: (x: number, z: number) => number;
  /** Heading of a drawn figure, 0 for an unknown one. */
  readonly headingOf: (entityId: number) => number;
  /** It is a creature: it bites, it does not swing a weapon. */
  readonly isCreature: (entityId: number) => boolean;
  /** It fights with what flies (a mage), not with a weapon in its hand. */
  readonly shoots: (entityId: number) => boolean;
  /** Family (`vfx`) of a skill of the catalog. */
  readonly familyOf: (skillId: string) => string;
  /** What an entity casts, null = nothing the state knows of. */
  readonly castOf: (entityId: number) => { skillId: string; castMs: number } | null;
  /** The figure nearest to a point, within `radiusM`. */
  readonly playerNear: (x: number, z: number, radiusM: number) => Body | null;
}

export interface ActionEffectsOptions {
  /** `prefers-reduced-motion`. */
  readonly calm?: boolean;
  readonly now?: () => number;
}

/** The skill whose mark strikes, null = a moment with a name. */
const skillOfMoment = (moment: FxMoment): string | null =>
  moment.startsWith('skill.') ? moment : null;

/** A blow of the combat message on its way through `swing` and `impact`. */
interface Blow {
  readonly event: SignedBlow;
  /** When the picture of it reaches the victim (s after now). */
  arrivesS: number;
  swung: boolean;
  landed: boolean;
  /** R2.2: it came from the one struck before. */
  hopped?: true;
}

export class ActionEffects {
  readonly stage: FxStage;
  private readonly looks: Looks;
  private readonly now: () => number;
  private blows: Blow[] = [];
  private readonly auras = new Map<number, Set<string>>();
  /** P6: who is lit wherever he goes, until when, and whether the list of his effects says so itself. */
  private readonly lit = new Map<number, { untilMs: number; readonly told: boolean }>();
  private readonly gained = new Map<string, number>();
  private readonly deaths: { x: number; z: number; atMs: number }[] = [];
  /** Level-ups that wait for the celebration before them, and their time. */
  private readonly levels: { entityId: number; atMs: number }[] = [];
  private lastQuestMs = Number.NEGATIVE_INFINITY;
  private arrival: { moment: 'arrive' | 'revive'; entityId: number; untilMs: number } | null = null;

  constructor(
    private readonly scene: Scene,
    visuals: EffectsVisuals,
    private readonly world: ActionWorld,
    { calm = false, now = () => performance.now() }: ActionEffectsOptions = {},
  ) {
    this.looks = new Looks(visuals);
    this.stage = new FxStage(scene, this.looks, world.heightAt, calm);
    this.now = now;
    setThrow(scene, (from, entityId, what) => this.thrown(from, entityId, what));
  }

  setQuality(quality: RenderQuality): void {
    this.stage.setQuality(quality);
  }

  // --- blows ------------------------------------------------------------------------------------

  /** `combat_events`, before `swing` and `impact` are told of the same blows. */
  strikes(events: readonly SignedBlow[]): void {
    this.blows = events.map((event) => ({ event, arrivesS: 0, swung: false, landed: false }));
    for (const event of events) {
      if (event.skill !== undefined) this.sign(event, event.skill);
      if (event.breaks !== undefined) {
        const { contact_s: delayS } = this.looks.visuals.flight;
        const look = this.looks.own(event.breaks, 'land');
        this.at(event.dst, (body) => this.stage.play(look, body, this.now(), { delayS }));
      }
      if (event.periodic === true && event.skill !== undefined) {
        this.at(event.dst, (body) =>
          this.stage.play(this.skill(event.skill!, 'tick'), body, this.now(), {
            entityId: event.dst,
          }),
        );
      }
      // A healing word has no swing: what it lets go plays here.
      if (event.heal === true && event.periodic !== true && event.src !== event.dst) {
        const blow = this.blows.find((one) => one.event === event)!;
        this.release(blow, this.world.bodyOf(event.src), this.world.bodyOf(event.dst));
      }
      // R2.1: a shield took it, or a part of it.
      if (event.absorbed !== undefined && event.absorbed > 0) {
        const { contact_s } = this.looks.visuals.flight;
        const swung = event.periodic !== true && event.hazard === undefined && event.mark !== true;
        this.moment('absorbed', event.dst, swung ? contact_s : 0);
      }
    }
  }

  /** P6: what a rule behind a button did, beside the look of the blow itself. */
  private sign({ dst, litMs = 0, passedFrom }: SignedBlow, skill: string): void {
    const nowMs = this.now();
    // The wound went on from the fallen one.
    if (passedFrom)
      this.at(dst, (body) => {
        const from = this.thing(passedFrom.x, passedFrom.z);
        this.stage.fly(this.looks.own(skill, 'hop'), from, body, nowMs);
      });
    if (litMs > 0 && this.lit.get(dst)?.told !== true) this.light(dst, skill, litMs, false);
  }

  /** P6: a small ring of light goes along under somebody. */
  private light(entityId: number, skill: string, forMs: number, told: boolean): void {
    this.last(keyOfLight(entityId), this.looks.own(skill, 'tick'), entityId);
    this.lit.set(entityId, { untilMs: this.now() + forMs, told });
  }

  private unlight(entityId: number): void {
    if (this.lit.delete(entityId)) this.stage.end(keyOfLight(entityId), this.now());
  }

  /**
   * One swing: the weapon, the claws or the bolt of the attacker, and the mark it leaves unless it missed. Answers when it
   * lands (s from now).
   */
  swing(src: number, dst: number, miss: boolean): number {
    const [from, to] = [this.world.bodyOf(src), this.world.bodyOf(dst)];
    if (!to) return 0;
    // A blow and a skill of one tick are two swings.
    const blow = this.blows.find(
      ({ event, swung }) =>
        !swung &&
        event.src === src &&
        event.dst === dst &&
        event.heal !== true &&
        event.periodic !== true,
    );
    if (blow) blow.swung = true;
    // R2.1: it came out of the ground, there and then; the place itself shows it (`land`).
    if (blow?.event.mark === true) return 0;
    if (!from) {
      // Whoever strikes stands out of sight: only the mark is seen (a skill has its own, `impact`).
      if (!miss && blow?.event.skill === undefined)
        this.stage.play(this.looks.moment('hit'), to, this.now());
      return 0;
    }
    if (blow?.event.skill !== undefined) {
      this.release(blow, from, to);
      return blow.arrivesS;
    }
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    const nowMs = this.now();
    const contactS = this.looks.visuals.flight.contact_s;
    const { fightsWith } = from;
    const shoots = fightsWith === 'spells' || this.world.shoots(src);
    let delayS = contactS;
    if (shoots) {
      // Also at arm's length: who writes runes has no weapon to swing.
      const bolt = this.looks.moment(fightsWith ? 'foe_bolt' : 'bolt');
      delayS = this.stage.fly(bolt, from, to, nowMs, {
        entityId: src,
        leastS: contactS,
      });
    } else if (fightsWith === 'weapon' || !this.world.isCreature(src)) {
      this.stage.play(this.looks.moment('strike'), from, nowMs, { heading, entityId: src });
    } else if (!miss) {
      this.stage.play(this.looks.moment('claws'), to, nowMs, { heading, struck: true });
    }
    if (miss) return delayS;
    const marks = { heading, struck: true, delayS };
    if (shoots) {
      const struck = this.looks.moment(fightsWith ? 'foe_bolt_hit' : 'bolt_hit');
      this.stage.play(struck, to, nowMs, marks);
    }
    if (blow?.event.crit) this.stage.play(this.looks.moment('crit'), to, nowMs, marks);
    else if (!shoots) this.stage.play(this.looks.moment('hit'), to, nowMs, marks);
    return delayS;
  }

  /** A skill lands (or heals): its look, once the flying one is there. */
  impact(dst: number, vfx: string): void {
    const to = this.world.bodyOf(dst);
    if (!to) return;
    const blow = this.blows.find(
      ({ event, landed }) => !landed && event.dst === dst && event.skill !== undefined,
    );
    if (blow) blow.landed = true;
    const from = blow && this.world.bodyOf(blow.event.src);
    const skillId = blow?.event.skill ?? '';
    const heals = blow?.event.heal === true;
    const nowMs = this.now();
    const options = {
      heading: from ? Math.atan2(to.x - from.x, to.z - from.z) : 0,
      struck: from !== to && !heals,
      entityId: dst,
      delayS: blow?.arrivesS ?? 0,
    };
    // P6: behind the first one a smaller look, where the skill has one.
    const small = blow?.hopped ? this.looks.own(skillId, 'tick') : null;
    const look = small ?? this.skill(skillId, heals ? 'heal' : 'hit', vfx);
    this.stage.play(look, to, nowMs, options);
    if (blow?.event.crit && !heals) this.stage.play(this.looks.moment('crit'), to, nowMs, options);
  }

  private release(blow: Blow, from: Body | null, to: Body | null): void {
    const { skill = '', src } = blow.event;
    if (!from || !to || skill === '') return;
    const nowMs = this.now();
    // R2.1: one swing that hits several bodies goes through the middle of them, once.
    const swing = this.blows.filter(
      ({ event }) =>
        event.src === src &&
        event.skill === skill &&
        event.periodic !== true &&
        event.heal === blow.event.heal &&
        (event.heal !== true || event.dst !== src),
    );
    if (swing[0] === blow)
      this.stage.play(this.skill(skill, 'release'), from, nowMs, {
        heading: this.towards(from, swing),
        entityId: src,
      });
    const leastS = this.looks.visuals.flight.contact_s;
    // R2.2: it goes on from the one before, who has to be reached first.
    const hop = this.skill(skill, 'hop');
    const before = hop ? swing[swing.indexOf(blow) - 1] : undefined;
    const via = before && this.world.bodyOf(before.event.dst);
    if (hop && before && via) {
      const { arrivesS: delayS } = before;
      blow.hopped = true;
      blow.arrivesS = this.stage.fly(hop, via, to, nowMs, { entityId: src, delayS, leastS });
      // P6: what was thrown by hand comes back into it.
      if (swing.at(-1) === blow && this.world.familyOf(skill) === 'physical')
        this.stage.fly(hop, to, from, nowMs, { entityId: src, delayS: blow.arrivesS, leastS });
      return;
    }
    const fly = this.skill(skill, 'fly');
    if (fly) blow.arrivesS = this.stage.fly(fly, from, to, nowMs, { entityId: src, leastS });
    else if (blow.event.heal !== true) blow.arrivesS = leastS;
  }

  /** The middle direction from a body to all who are struck. */
  private towards(from: Body, blows: readonly Blow[]): number {
    let [x, z] = [0, 0];
    for (const { event } of blows) {
      const to = this.world.bodyOf(event.dst);
      if (!to) continue;
      const metres = Math.hypot(to.x - from.x, to.z - from.z) || 1;
      x += (to.x - from.x) / metres;
      z += (to.z - from.z) / metres;
    }
    return Math.atan2(x, z);
  }

  // --- what lasts ---------------------------------------------------------------------------------

  /** A cast begins (family of the skill) or is over (null), whatever ended it. */
  cast(entityId: number, vfx: string | null): void {
    const nowMs = this.now();
    if (vfx === null) {
      this.stage.end(keyOfCast(entityId), nowMs);
      return;
    }
    const cast = this.world.castOf(entityId);
    const look = this.skill(cast?.skillId ?? '', 'cast', vfx);
    this.last(keyOfCast(entityId), look, entityId, (cast?.castMs ?? 0) / 1000);
  }

  /** The own character works on something (a quest object). */
  using(entityId: number, on: boolean): void {
    if (on) this.last(keyOfCast(entityId), this.looks.moment('using'), entityId);
    else this.stage.end(keyOfCast(entityId), this.now());
  }

  rooted(entityId: number, on: boolean): void {
    if (on) this.last(keyOfRoot(entityId), this.looks.moment('rooted'), entityId);
    else this.stage.end(keyOfRoot(entityId), this.now());
  }

  /** The own character calls a stone (`castMs` = the whole call); null = the call is over. */
  travelling(entityId: number, castMs: number | null, stone: { x: number; z: number } | null) {
    const nowMs = this.now();
    this.stage.end(STONE_KEY, nowMs);
    if (castMs === null) {
      this.stage.end(TRAVEL_KEY, nowMs);
      return;
    }
    const castS = castMs / 1000;
    this.last(TRAVEL_KEY, this.looks.moment('travel'), entityId, castS);
    if (!stone) return;
    const look = this.looks.moment('travel_stone');
    this.stage.begin(STONE_KEY, look, this.thing(stone.x, stone.z), nowMs, { castS });
  }

  /** `effects` of the own character or the target: what is new shines up, what lasts keeps a quiet sign. */
  effects({ entity, list }: Pick<EffectsMessage, 'entity'> & { list: readonly SignedEffect[] }) {
    const nowMs = this.now();
    const before = this.auras.get(entity);
    const now = new Set<string>();
    const light = list.find((effect) => effect.lit && effect.remainingMs > 0);
    if (light) this.light(entity, light.skillId, light.remainingMs, true);
    else if (this.lit.get(entity)?.told) this.unlight(entity);
    for (const effect of list) {
      if (effect.lit) continue;
      const { dazed, skillId, remainingMs } = effect;
      const key = keyOfAura(entity, skillId);
      // A wound or a chain came with the blow that made it: that was its picture.
      const own =
        !dazed &&
        (effect.kind === 'buff' || effect.kind === 'hot' || this.looks.beginsAlone(skillId));
      if (own && justBegan(effect) && nowMs - (this.gained.get(key) ?? -Infinity) > FRESH_MS) {
        this.gained.set(key, nowMs);
        this.at(entity, (body) =>
          this.stage.play(this.skill(skillId, 'gain'), body, nowMs, {
            entityId: entity,
            heading: this.world.headingOf(entity),
          }),
        );
      }
      const aura = dazed ? this.looks.get(DAZED) : this.skill(skillId, 'aura');
      if (!aura || remainingMs <= 0 || now.size >= MAX_AURAS) continue;
      now.add(skillId);
      // The same one again changes nothing; one that nobody could see yet begins now.
      this.last(key, aura, entity);
    }
    for (const skillId of before ?? []) {
      if (!now.has(skillId)) this.stage.end(keyOfAura(entity, skillId), nowMs);
    }
    if (now.size > 0) this.auras.set(entity, now);
    else this.auras.delete(entity);
    // Only the last moments matter; the map never grows with the visit.
    for (const [key, atMs] of this.gained) if (nowMs - atMs > FRESH_MS) this.gained.delete(key);
  }

  /** D2: a pebble of the companion, who is no entity; K1: a bun or a loaf for his friend. */
  private thrown(from: Body, entityId: number, what: Thrown): number {
    const { food, pebble } = this.looks.visuals;
    const looks = what === 'pebble' ? pebble : food?.[what];
    const to = this.world.bodyOf(entityId);
    if (!looks || !to) return 0;
    const nowMs = this.now();
    const strikes = what === 'pebble';
    const delayS = this.stage.fly(this.looks.get(looks.fly), from, to, nowMs, {
      leastS: strikes ? PEBBLE_S : FOOD_S,
    });
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    const lands = strikes ? { heading, struck: true, delayS } : { heading, entityId, delayS };
    this.stage.play(this.looks.get(looks.hit), to, nowMs, lands);
    return delayS;
  }

  // --- moments ------------------------------------------------------------------------------------

  /** A look with a name at a body. */
  moment(moment: FxMoment, entityId: number, delayS = 0): void {
    this.at(entityId, (body) =>
      this.stage.play(this.lookOf(moment), body, this.now(), {
        entityId,
        delayS,
        heading: this.world.headingOf(entityId),
      }),
    );
  }

  levelUp(entityId: number): void {
    const nowMs = this.now();
    const free = this.lastQuestMs + CELEBRATION_MS;
    // A hidden tab hears of everybody's levels and draws none.
    if (this.levels.length >= MAX_LEVELS) this.levels.shift();
    this.levels.push({ entityId, atMs: Math.max(nowMs, free, nowMs + SAME_MOMENT_MS) });
  }

  /** A quest is done; the level it brought waits for the end of this. */
  questDone(entityId: number): void {
    const nowMs = this.now();
    this.lastQuestMs = nowMs;
    for (const level of this.levels) level.atMs = Math.max(level.atMs, nowMs + CELEBRATION_MS);
    this.moment('quest_done', entityId);
    this.moment('quest_done_second', entityId, SECOND_RING_MS / 1000);
  }

  /** The state says that somebody died, or lives again. */
  died(entityId: number, creature: boolean): void {
    const body = this.world.bodyOf(entityId);
    if (!body) return;
    if (creature) {
      this.deaths.push({ x: body.x, z: body.z, atMs: this.now() });
      if (this.deaths.length > MAX_DEATHS) this.deaths.shift();
    }
    // Nothing goes on around the dead.
    this.forget(entityId);
    const { smoke } = body;
    if (!smoke) this.moment(creature ? 'mob_death' : 'player_death', entityId);
    else {
      // R2.2: nobody lies there, it runs off into smoke.
      const at = this.thing(body.x + smoke.dx, body.z + smoke.dz);
      this.stage.play(this.lookOf(smoke.look ?? 'smoke_out'), at, this.now(), {
        delayS: smoke.afterS,
      });
    }
  }

  /** The own character stands somewhere else now: played when the world is seen again. */
  arrived(entityId: number, revived: boolean): void {
    // Who lives again wakes up at another place: that is one moment, not two.
    if (!revived && this.arrival) return;
    this.arrival = {
      moment: revived ? 'revive' : 'arrive',
      entityId,
      untilMs: this.now() + ARRIVE_WAIT_MS,
    };
  }

  /** A drop lies there now. Only one that fell just now is worth a look. */
  dropped(x: number, z: number, color: Color): void {
    const nowMs = this.now();
    const fell = this.deaths.some(
      (death) => nowMs - death.atMs < FELL_MS && Math.hypot(death.x - x, death.z - z) < FELL_M,
    );
    if (!fell) return;
    this.stage.play(this.looks.moment('drop'), this.thing(x, z), nowMs, { color });
  }

  /** A drop is gone: into the hands of whoever stands beside it, or nothing at all. */
  taken(x: number, z: number, color: Color): void {
    const by = this.world.playerNear(x, z, TOOK_M);
    if (!by) return;
    const nowMs = this.now();
    const delayS = this.stage.fly(this.looks.moment('pickup'), this.thing(x, z), by, nowMs, {
      color,
      leastS: PICKUP_S,
    });
    this.stage.play(this.looks.moment('picked'), by, nowMs, { color, delayS });
  }

  /** Something without a body of its own opens or wakes at a place, or a mark on the ground strikes there (R2.1). */
  atPlace(moment: FxMoment, x: number, z: number, heading = 0): void {
    this.stage.play(this.lookOf(moment), this.thing(x, z), this.now(), { heading });
  }

  /** Every frame, after the figures moved. `covered` = nobody sees the world. */
  update(nowMs: number, covered: boolean): void {
    for (let i = this.levels.length - 1; i >= 0; i -= 1) {
      const { entityId, atMs } = this.levels[i]!;
      if (atMs > nowMs) continue;
      this.levels.splice(i, 1);
      this.moment('level_up', entityId);
    }
    if (this.arrival && !covered) {
      const { moment, entityId, untilMs } = this.arrival;
      this.arrival = null;
      if (nowMs < untilMs) this.moment(moment, entityId);
    }
    for (const [entityId, { untilMs }] of this.lit) if (untilMs <= nowMs) this.unlight(entityId);
    this.stage.update(nowMs, this.world.bodyOf);
  }

  /** An entity left the view. */
  forget(entityId: number): void {
    const nowMs = this.now();
    this.stage.end(keyOfCast(entityId), nowMs);
    this.stage.end(keyOfRoot(entityId), nowMs);
    this.unlight(entityId);
    for (const skillId of this.auras.get(entityId) ?? []) {
      this.stage.end(keyOfAura(entityId, skillId), nowMs);
    }
    this.auras.delete(entityId);
  }

  clear(): void {
    this.stage.clear();
    this.blows = [];
    this.auras.clear();
    this.lit.clear();
    this.gained.clear();
    this.deaths.length = 0;
    this.levels.length = 0;
    this.arrival = null;
    this.lastQuestMs = Number.NEGATIVE_INFINITY;
  }

  dispose(): void {
    setThrow(this.scene, null);
    this.clear();
    this.stage.dispose();
  }

  private lookOf(moment: FxMoment) {
    const skillId = skillOfMoment(moment);
    return skillId === null
      ? this.looks.moment(moment as FxNamedMoment)
      : this.skill(skillId, 'land');
  }

  private skill(skillId: string, part: SkillPart, vfx = this.world.familyOf(skillId)) {
    return this.looks.skill(skillId, vfx, part);
  }

  private at(entityId: number, play: (body: Body) => void): void {
    const body = this.world.bodyOf(entityId);
    if (body) play(body);
  }

  private last(key: string, look: Parameters<FxStage['begin']>[1], entityId: number, castS = 0) {
    this.at(entityId, (body) =>
      this.stage.begin(key, look, body, this.now(), {
        entityId,
        castS,
        heading: this.world.headingOf(entityId),
      }),
    );
  }

  /** A small thing on the ground. */
  private thing(x: number, z: number): Body {
    return { x, y: this.world.heightAt(x, z), z, top: 0.6, radius: 0.6 };
  }
}
