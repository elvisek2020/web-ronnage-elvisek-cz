/**
 * R2.2 (docs/milestones/R2.md §14.3): a creature that is a person. Its body is a `CharacterFigure` like that of a player (the same files, one
 * mesh, `low` = the procedural figure in the colours of its clothes); here is what makes it a Popelář: the scarf over the mouth, the pose
 * of a cast and the blow of a skill, and what happens when it is beaten: it tears the scarf off, runs a few steps and is gone in smoke
 * (`flight.ts`), or falls like every creature. The server says `dead` and nothing else; the body, the loot and their times are its own.
 *
 * R2.4 `defeat: fade` (docs/modules/client-encounters.md): somebody who is a fire that remembers. Embers glow in him (`ember-body.ts`), he
 * comes out of the fire from the feet up, kneels while he is broken, and beaten he kneels and goes out the way he came. HN: an empty suit of
 * armour is one of those without any fire (`tin-suit.ts`): it steps down from its stand, and beaten it kneels there until it is gone.
 */
import { voiceCallOf, type ItemCatalog, type MobPerson } from '@ronnage/content-schema';
import { Color, Group, Vector3 } from 'three';
import type { AssetRegistry } from '../assets/asset-registry';
import type { RenderCatalog } from '../assets/catalog';
import { CharacterFigure } from './character-figure';
import { emberUniforms, type EmberUniforms } from './ember-body';
import { emberOf } from './ember-state';
import { type Beaten, flightPose, type FlightPlan, goneAtS, planFlight, smokeAtS } from './flight';
import { freeGround } from './free-ground';
import type { Fled, MobBody, Smoke } from './mob-body';
import {
  CAST_ACT,
  castActOf,
  FLEE_ACT,
  fightsWithSpells,
  KNEEL_ACT,
  mirrorLook,
  mobPersonLook,
  strikeActOf,
  TEAR_ACT,
} from './mob-person';
import { mirroredNow } from './mirror-state';
import { Scarf, SCARF_BONE } from './scarf';
import { Carried, carriedBy, POLE_SCALE } from './carried';
import { trialBodyOf } from '../../encounters/trial-mobs';
import { FEELS_ACT, TinSuit } from './tin-suit';

/** Picking and selection radius of a person (m). */
const RADIUS_M = 0.5;
/** A blow this soon after a cast is the blow of that skill (ms): the mark strikes in the tick in which the cast ends. */
const STRIKE_MS = 700;

export interface PersonMobOptions {
  readonly registry: AssetRegistry;
  readonly catalog: RenderCatalog;
  readonly items: ItemCatalog | null;
  readonly models: boolean;
  /** Entity: what the fire in it does is said by `emberOf`. */
  readonly id?: number;
  /** P2: what it has with it beside its weapon (`carried.ts`). */
  readonly templateId?: string;
}

/** Voice of the Bdělí (`mob_call.<voice>`), how slow they are while they only stand, and how long after they did something (ms). */
const TIRED_VOICE = 'vigil';
/** What their song lets rise is the fog they go into. */
const MIST = 'skill.vigil_lullaby' as const;
const TIRED_PACE = 0.55;
const RESTS_AFTER_MS = 1_800;

/** Palette of a shadow (effects.yaml). */
const SHADE = 'second_shadow';
/** The heat of the embers follows a new phase (1/s). */
const HEAT_RATE = 0.8;
/** HN: beaten, the suit kneels this long and is gone in this time (s), all within the 4 s of the server (`balance.spawn.corpse_s`). */
const TIN_LEAVES = { kneel_s: 3.1, out_s: 0.8 } as const;
/** So much of the way out of the fire he is still on his knees. */
const RISES_KNEELING = 0.45;

const LATE = new Color();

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
  /** R2.4: the fire in him, null = an ordinary person. */
  private readonly ember: EmberUniforms | null;
  /** He goes out since (ms); `old` = nobody saw him standing. */
  private fading: { readonly atMs: number; readonly old: boolean } | null = null;
  private kneeling = false;
  /** R3: colours of the outline of a shadow, null = no shadow. */
  private readonly shade: { readonly light: string; readonly deep: string } | null;
  private readonly foot = new Vector3();
  /** P2: the Bdělí have not slept for a long time: they breathe slowly and go into the fog, not into smoke. */
  private readonly tired: boolean;
  private readonly carried: Carried | null;
  private restsFromMs = 0;
  /** HN: nobody is in there. */
  private readonly tin: TinSuit | null;

  constructor(
    person: MobPerson,
    color: string,
    private readonly options: PersonMobOptions,
  ) {
    const { catalog, items, models, registry } = options;
    this.scarf = person.scarf === undefined ? null : new Scarf(person.scarf);
    this.flees = person.defeat === 'flee' && catalog.visuals.characters.people !== undefined;
    // R3: the shadow of the own character; nobody known yet = the person of the content.
    const mirrored = person.mirror === true ? mirroredNow() : null;
    const asClass = mirrored ? { class: mirrored.classId as MobPerson['class'] } : person;
    this.fightsWith = fightsWithSpells(catalog, asClass) ? 'spells' : 'weapon';
    this.shade = person.mirror === true ? (catalog.visuals.effects?.palettes[SHADE] ?? null) : null;
    const own = mirrored
      ? mirrorLook(catalog, items, person, mirrored, color)
      : mobPersonLook(catalog, items, person, color);
    const longer = carriedBy(options.templateId ?? '') === 'pole' ? POLE_SCALE : 1;
    const gear = own.gear.map((piece) => ({
      ...piece,
      mount: { ...piece.mount, scale: piece.mount.scale * longer },
    }));
    const isTin = trialBodyOf(options.templateId ?? '') === 'armour';
    this.tin = isTin ? new TinSuit(options.id, this.ground) : null;
    const plainLook = longer === 1 ? own : { ...own, gear };
    const hand = catalog.visuals.characters.people?.flight.tear;
    const look = isTin ? TinSuit.dress(plainLook, hand) : plainLook;
    this.tired = voiceCallOf(person.calls?.fight[0]?.text_key ?? '')?.voice === TIRED_VOICE;
    this.acts = look.acts ?? {};
    const { fade } = catalog.visuals.characters.people ?? {};
    this.ember = person.defeat === 'fade' && fade ? emberUniforms() : null;
    if (this.ember && this.shade) this.ember.uEmberShade.value = 1;
    this.character = new CharacterFigure(look, {
      registry,
      catalog,
      models,
      shadows: true,
      corpseFades: !this.flees && !this.ember,
      ...(this.ember ? { ember: this.ember } : {}),
      onModelChange: () => this.bodyChanged(),
    });
    this.root.add(this.character.root);
    this.carried = Carried.of(options.templateId, this.root);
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
    if (this.kneeling) return;
    this.restsFromMs = nowMs + RESTS_AFTER_MS;
    const skill = this.casting !== '' ? this.casting : this.lastCast;
    const strikes = this.casting !== '' || nowMs - this.castEndedMs < STRIKE_MS;
    this.lastCast = '';
    if (strikes && skill !== '' && this.character.act(strikeActOf(skill), nowMs)) return;
    this.character.attack(nowMs);
  }

  hit(nowMs: number, landsMs = nowMs): void {
    this.restsFromMs = nowMs + RESTS_AFTER_MS;
    if (this.flight === null && this.fading === null) this.character.hit(nowMs, landsMs);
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
    // Somebody who runs off or goes out never falls.
    if (this.ember) this.fade(dead, nowMs);
    else if (!this.flees) this.character.setDead(dead, nowMs);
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

  get out(): boolean {
    return this.fading !== null && !this.character.root.visible;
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
    const mist = this.tired ? { look: MIST } : {};
    return { dx: Math.sin(heading) * metres, dz: Math.cos(heading) * metres, afterS, ...mist };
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
      if (gone) {
        this.carry(nowMs, false);
        return;
      }
    }
    if (this.ember && !this.burn(this.ember, dtS, nowMs, scale)) return;
    // The next blow cuts it short.
    const idle = !moving && this.casting === '' && !this.kneeling;
    if (this.tin?.feels(idle, nowMs)) this.character.act(FEELS_ACT, nowMs);
    const rests =
      this.tired && !moving && !flight && this.casting === '' && nowMs >= this.restsFromMs;
    this.character.update(rests ? dtS * TIRED_PACE : dtS, nowMs, {
      walkedM: walkedM / Math.max(scale, 0.2),
      moving: moving || this.running,
      full,
    });
    this.carry(nowMs, this.bodyShown, scale);
  }

  private carry(nowMs: number, shown: boolean, scale = 1): void {
    this.tin?.update(
      (bone) => this.character.carrierOf(bone),
      this.modelShown,
      shown,
      scale,
      nowMs,
      this.height,
    );
    this.carried?.update((bone) => this.character.carrierOf(bone), this.modelShown, shown, nowMs);
  }

  dispose(): void {
    this.carried?.dispose();
    this.tin?.dispose();
    this.scarf?.dispose();
    this.character.dispose();
    this.root.removeFromParent();
    this.ground.removeFromParent();
  }

  // --- R2.4: a fire that remembers ---------------------------------------------------------------------

  private get fadeRules() {
    return this.options.catalog.visuals.characters.people?.fade;
  }

  private fade(dead: boolean, nowMs: number): void {
    if (!dead) {
      this.fading = null;
      this.character.root.visible = true;
      return;
    }
    if (this.fading) return;
    this.fading = { atMs: nowMs, old: !this.seen };
    this.casting = '';
  }

  /** The fire of this frame; false = nothing of him is left to draw. */
  private burn(ember: EmberUniforms, dtS: number, nowMs: number, scale: number): boolean {
    const rules = this.tin ? { ...this.fadeRules!, ...TIN_LEAVES } : this.fadeRules;
    if (!rules) return true;
    const { fading } = this;
    const { heat, kneelsUntilMs, risesAtMs } = emberOf(this.options.id ?? 0);
    ember.uEmberFoot.value = this.root.getWorldPosition(this.foot).y;
    ember.uEmberTall.value = this.height * scale;
    ember.uEmberTime.value += dtS;
    const step = Math.min(dtS * HEAT_RATE, 1);
    ember.uEmberHeat.value += (heat - ember.uEmberHeat.value) * step;
    ember.uEmberVein.value.set(rules.vein).lerp(LATE.set(rules.vein_late), ember.uEmberHeat.value);
    ember.uEmberHem.value.set(rules.hem);
    if (this.shade) {
      ember.uEmberVein.value.set(this.shade.deep);
      ember.uEmberHem.value.set(this.shade.light);
    }
    // HN: a suit has nothing to come out of.
    this.tin?.shine(ember, dtS, nowMs);
    const comes = risesAtMs === null || this.tin ? 1 : (nowMs - risesAtMs) / (rules.rise_s * 1000);
    const goes = fading ? ((nowMs - fading.atMs) / 1000 - rules.kneel_s) / rules.out_s : 0;
    const rises = comes < 1 && !fading;
    ember.uEmberRises.value = rises ? 1 : 0;
    ember.uEmberGone.value = Math.min(Math.max(rises ? comes : goes, 0), 1);
    const gone = fading !== null && (fading.old || goes >= 1);
    this.character.root.visible = !gone;
    if (gone) return false;
    this.kneel(
      fading !== null || nowMs < kneelsUntilMs || (rises && comes < RISES_KNEELING),
      nowMs,
    );
    return true;
  }

  private kneel(down: boolean, nowMs: number): void {
    if (down === this.kneeling) return;
    this.kneeling = down;
    this.sink();
    if (down) this.character.hold(KNEEL_ACT, nowMs);
    else this.pose(nowMs);
  }

  /** The procedural figure (`low`) has no clips: it goes down as somebody who kneels, never cross-legged. */
  private sink(): void {
    this.character.setSitting(this.kneeling && !this.modelShown, 'kneeling');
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
    if (this.kneeling) return;
    const own = castActOf(this.casting);
    const name = Object.hasOwn(this.acts, own) ? own : CAST_ACT;
    this.character.hold(this.casting === '' ? null : name, nowMs);
  }

  /** Another model hangs in the scene: the scarf moves to it, and it goes on with what it did. */
  private bodyChanged(): void {
    // A model that is loaded already reports out of the constructor.
    if (!(this.character as CharacterFigure | undefined)) return;
    this.sink();
    if (!this.torn) this.scarf?.wear(this.character.carrierOf(SCARF_BONE), !this.modelShown);
    const nowMs = performance.now();
    if (this.running) this.character.hold(FLEE_ACT, nowMs, true);
    else if (this.kneeling) this.character.hold(KNEEL_ACT, nowMs);
    else if (this.casting !== '') this.pose(nowMs);
  }
}
