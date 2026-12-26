/**
 * R2.2 (docs/milestones/R2.md §14.3): a creature that is a person. Its body is a `CharacterFigure` like that of a player (the same files, one
 * mesh, `low` = the procedural figure in the colours of its clothes); here is what makes it a Popelář: the scarf over the mouth, the pose
 * of a cast and the blow of a skill, and what happens when it is beaten: it tears the scarf off, runs a few steps and is gone in smoke
 * (`flight.ts`), or falls like every creature. The server says `dead` and nothing else; the body, the loot and their times are its own.
 */
import type { ItemCatalog, MobPerson } from '@ronnage/content-schema';
import { Group } from 'three';
import type { AssetRegistry } from '../assets/asset-registry';
import type { RenderCatalog } from '../assets/catalog';
import { CharacterFigure } from './character-figure';
import { type Beaten, flightPose, type FlightPlan, goneAtS, planFlight, smokeAtS } from './flight';
import { freeGround } from './free-ground';
import type { Fled, MobBody, Smoke } from './mob-body';
import {
  CAST_ACT,
  castActOf,
  FLEE_ACT,
  fightsWithSpells,
  mobPersonLook,
  strikeActOf,
  TEAR_ACT,
} from './mob-person';
import { Scarf, SCARF_BONE } from './scarf';

/** Picking and selection radius of a person (m). */
const RADIUS_M = 0.5;
/** A blow this soon after a cast is the blow of that skill (ms): the mark strikes in the tick in which the cast ends. */
const STRIKE_MS = 700;

export interface PersonMobOptions {
  readonly registry: AssetRegistry;
  readonly catalog: RenderCatalog;
  readonly items: ItemCatalog | null;
  readonly models: boolean;
}

interface Flight {
  readonly plan: FlightPlan;
  readonly atMs: number;
  /** It was never seen standing: there is nobody to run. */
  readonly old: boolean;
}

export class PersonMobFigure implements MobBody {
  readonly root = new Group();
  /** What stays at the feet when it runs off; stands and faces like the figure did. */
  readonly ground = Object.assign(new Group(), { name: 'person-ground' });
  readonly radius = RADIUS_M;
  readonly fightsWith: 'weapon' | 'spells';
  private readonly character: CharacterFigure;
  private readonly scarf: Scarf | null;
  private readonly flees: boolean;
  private readonly acts: Readonly<Record<string, unknown>>;
  private flight: Flight | null = null;
  private casting = '';
  private castEndedMs = Number.NEGATIVE_INFINITY;
  private lastCast = '';
  private torn = false;
  private running = false;
  private seen = false;

  constructor(
    person: MobPerson,
    color: string,
    private readonly options: PersonMobOptions,
  ) {
    const { catalog, items, models, registry } = options;
    this.scarf = person.scarf === undefined ? null : new Scarf(person.scarf);
    this.flees = person.defeat === 'flee' && catalog.visuals.characters.people !== undefined;
    this.fightsWith = fightsWithSpells(catalog, person) ? 'spells' : 'weapon';
    const look = mobPersonLook(catalog, items, person, color);
    this.acts = look.acts ?? {};
    this.character = new CharacterFigure(look, {
      registry,
      catalog,
      models,
      shadows: true,
      corpseFades: !this.flees,
      onModelChange: () => this.bodyChanged(),
    });
    this.root.add(this.character.root);
    this.bodyChanged();
  }

  get height(): number {
    return this.character.height;
  }

  get modelShown(): boolean {
    return this.character.modelShown;
  }

  get bodyShown(): boolean {
    return this.character.bodyShown;
  }

  get animated(): boolean {
    return this.character.animated;
  }

  setModels(enabled: boolean): void {
    this.character.setModels(enabled);
    this.bodyChanged();
  }

  setCastShadow(cast: boolean): void {
    this.character.setCastShadow(cast);
  }

  /** The plain blow, or that of the skill it has just cast. */
  attack(nowMs: number): void {
    const skill = this.casting !== '' ? this.casting : this.lastCast;
    const strikes = this.casting !== '' || nowMs - this.castEndedMs < STRIKE_MS;
    this.lastCast = '';
    if (strikes && skill !== '' && this.character.act(strikeActOf(skill), nowMs)) return;
    this.character.attack(nowMs);
  }

  hit(nowMs: number, landsMs = nowMs): void {
    if (this.flight === null) this.character.hit(nowMs, landsMs);
  }

  /** What it casts by the state, '' = nothing. */
  cast(skillId: string, nowMs: number): void {
    if (skillId === this.casting) return;
    if (skillId === '') {
      this.castEndedMs = nowMs;
      this.lastCast = this.casting;
    }
    this.casting = skillId;
    this.pose(nowMs);
  }

  setDead(dead: boolean, nowMs: number): void {
    // Somebody who runs off never falls.
    if (!this.flees) this.character.setDead(dead, nowMs);
    else if (!dead) this.standAgain();
    if (!dead) this.seen = true;
  }

  /** It is beaten where it stands; `side` = to which side it turns first when the way straight on is closed. */
  flee(at: Beaten, side: 1 | -1, nowMs: number): void {
    const { rules } = this;
    if (!this.flees || !rules || this.flight) return;
    this.flight = {
      plan: planFlight(at, rules, freeGround(), side),
      atMs: nowMs,
      old: !this.seen,
    };
    this.casting = '';
    this.character.act(TEAR_ACT, nowMs);
    this.character.vanish(nowMs + smokeAtS(rules) * 1000, rules.smoke_s);
  }

  /** Where it is by now, null = it does not run. */
  fled(nowMs: number): Fled | null {
    const { flight, rules } = this;
    if (!flight || !rules) return null;
    const seconds = (nowMs - flight.atMs) / 1000;
    return {
      pose: flightPose(flight.plan, rules, seconds),
      gone: flight.old || seconds >= goneAtS(rules),
    };
  }

  /** The place of the smoke from where it was beaten (m), and when it bursts (s after that); null = nobody ran. */
  get smoke(): Smoke | null {
    const { flight, rules } = this;
    if (!flight || !rules || flight.old) return null;
    const afterS = smokeAtS(rules);
    // Where it will be in the middle of the smoke, not behind it.
    const { metres } = flightPose(flight.plan, rules, afterS + rules.smoke_s / 2);
    const { heading } = flight.plan;
    return { dx: Math.sin(heading) * metres, dz: Math.cos(heading) * metres, afterS };
  }

  update(
    dtS: number,
    nowMs: number,
    walkedM: number,
    moving: boolean,
    scale: number,
    full: boolean,
  ): void {
    const { flight, rules } = this;
    if (flight && rules) {
      const seconds = (nowMs - flight.atMs) / 1000;
      if (!this.torn && seconds >= rules.scarf_s) this.tear(flight, nowMs);
      this.scarf?.fall(nowMs, rules.scarf_lies_s - rules.scarf_s, rules.fade_s);
      if (!this.running && seconds >= rules.tear_s) {
        this.running = true;
        this.character.hold(FLEE_ACT, nowMs, true);
      }
      const gone = flight.old || seconds >= goneAtS(rules);
      this.character.root.visible = !gone;
      if (gone) return;
    }
    this.character.update(dtS, nowMs, {
      walkedM: walkedM / Math.max(scale, 0.2),
      moving: moving || this.running,
      full,
    });
  }

  dispose(): void {
    this.scarf?.dispose();
    this.character.dispose();
    this.root.removeFromParent();
    this.ground.removeFromParent();
  }

  private get rules() {
    return this.options.catalog.visuals.characters.people?.flight;
  }

  private tear(flight: Flight, nowMs: number): void {
    this.torn = true;
    if (flight.old) this.scarf?.hide();
    else this.scarf?.tear(this.ground, this.height * 0.88, nowMs);
  }

  private standAgain(): void {
    if (!this.flight) return;
    this.flight = null;
    this.torn = false;
    this.running = false;
    this.character.root.visible = true;
    this.character.hold(null, 0);
    this.character.vanish(null);
    this.bodyChanged();
  }

  /** The pose of what it casts, or none. */
  private pose(nowMs: number): void {
    const own = castActOf(this.casting);
    const name = Object.hasOwn(this.acts, own) ? own : CAST_ACT;
    this.character.hold(this.casting === '' ? null : name, nowMs);
  }

  /** Another model hangs in the scene: the scarf moves to it, and it goes on with what it did. */
  private bodyChanged(): void {
    // A model that is loaded already reports out of the constructor.
    if (!(this.character as CharacterFigure | undefined)) return;
    if (!this.torn) this.scarf?.wear(this.character.carrierOf(SCARF_BONE), !this.modelShown);
    const nowMs = performance.now();
    if (this.running) this.character.hold(FLEE_ACT, nowMs, true);
    else if (this.casting !== '') this.pose(nowMs);
  }
}
