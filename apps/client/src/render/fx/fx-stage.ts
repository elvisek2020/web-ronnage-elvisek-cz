/**
 * The stage of the effects (docs/modules/client-effects.md): plays a look of content/visuals/effects.yaml at a place, now or a
 * moment later, or for as long as something lasts. Three draw calls for everything together (`marks`, `ribbons`, `motes`), none
 * when nothing plays, and nothing is made while it plays. Who wants an effect calls `play`, `fly`, `begin` and `end`; what the
 * game is about knows only `action-effects.ts`.
 */
import type { Color } from 'three';
import { Group, Vector3, type Scene } from 'three';
import type { FxMarkLayer, FxMoment, FxMotesLayer, FxRibbonLayer } from '@ronnage/content-schema';
import { FLASH_LIGHTS, nightLightLevel } from '../atmosphere/night-lights';
import type { RenderQuality } from '../render-quality';
import { flightSeconds, type Looks, type ReadyLayer, type ReadyLook } from './looks';
import { Marks, type Mark } from './marks';
import { Motes, type Mote } from './motes';
import { Ribbons, type Ribbon } from './ribbons';
import { createRuneTexture } from './runes';
import { FX_CARRIERS, fxGainOf, fxLightNow, type FxUniforms } from './shared';

/** Feet, height and half width of a body (`MobFigures.position`). */
export interface Body {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly top: number;
  readonly radius: number;
  /** R2.2: a creature that is a person: how it fights. */
  readonly fightsWith?: 'weapon' | 'spells';
  /** R2.2: beaten, it runs off and is gone in smoke, so far from here (m) and so much later (s). */
  readonly smoke?: {
    readonly dx: number;
    readonly dz: number;
    readonly afterS: number;
    readonly look?: FxMoment;
  };
  /** R2.2: it ran off already, nobody stands here any more. */
  readonly fled?: true;
}
export type BodyOf = (entityId: number) => Body | null;

export interface PlayOptions {
  /** Where the look faces (heading of an entity). */
  heading?: number;
  /** The one hit from `heading`: sparks fly on that side of the body. */
  struck?: boolean;
  /** Who carries what follows a body. */
  entityId?: number;
  delayS?: number;
  /** Instead of both colours of the palette (the rarity of a drop). */
  color?: Color;
  /** A flight takes at least this long (s). */
  leastS?: number;
  /** Length of the cast, for what writes itself meanwhile. */
  castS?: number;
}

/** A person: the looks are drawn for this one and grow with the body. */
const USUAL_RADIUS_M = 0.6;
const SIZES: readonly [number, number] = [0.65, 2.2];
const HAND = { height: 0.62, forwardM: 0.5 } as const;
/** From this far a flying look has its whole bow (m). */
const FULL_BOW_M = 5;
/** A flash of light in the night, against 1 by day: the exposure of the night does the rest. */
const NIGHT_FLASH = 0.55;
/** Things that may last at once; the oldest gives way. */
const MAX_LASTING = 32;
/** What fades or flies on after a look has ended still follows its body for so long (s), longer than any layer lives. */
const CARRY_ON_S = 6;
const RAD = Math.PI / 180;
const TURN = Math.PI * 2;

interface Lasting {
  readonly key: string;
  readonly look: ReadyLook;
  readonly entityId: number | null;
  readonly heading: number;
  body: Body;
  marks: { place: number; outS: number }[];
  ribbons: { place: number; outS: number }[];
  /** When each layer that repeats comes again. */
  due: number[];
}

export class FxStage {
  private readonly group = new Group();
  private readonly uniforms: FxUniforms;
  private readonly marks: Marks;
  private readonly motes: Motes;
  private readonly ribbons: Ribbons;
  private readonly lasting = new Map<string, Lasting>();
  /** Who carries something: the entity, where it stood, until when. Index 0 = nobody. */
  private readonly carriers = Array.from({ length: FX_CARRIERS }, () => ({
    entityId: -1,
    x: 0,
    y: 0,
    z: 0,
    endS: 0,
  }));
  private readonly lights = FLASH_LIGHTS.map(() => ({ bornS: 0, lifeS: 0, intensity: 0 }));
  /** `performance.now()` of zero seconds: moved whenever nothing plays, so the numbers of the shader stay small. */
  private zeroMs = 0;
  private nowS = 0;
  private seed = 1;
  private rich = true;
  /** Motes drawn of all, and whether nothing may move much. */
  private share = 1;
  private lit = true;
  private gain: number = fxGainOf({ postProcessing: 'none' });

  constructor(
    scene: Scene,
    private readonly looks: Looks,
    private readonly heightAt: (x: number, z: number) => number,
    private readonly calm = false,
  ) {
    this.uniforms = {
      uTime: { value: 0 },
      uGain: { value: this.gain },
      uDay: { value: 1 },
      uRunes: { value: createRuneTexture() },
      uCarried: { value: Array.from({ length: FX_CARRIERS }, () => new Vector3()) },
    };
    const { pool } = looks.visuals;
    this.marks = new Marks(pool.marks, this.uniforms, heightAt);
    this.ribbons = new Ribbons(pool.ribbons, this.uniforms);
    this.motes = new Motes(pool.motes, this.uniforms);
    this.group.name = 'fx';
    this.group.add(this.marks.mesh, this.ribbons.mesh, this.motes.mesh);
    scene.add(this.group);
  }

  setQuality(quality: Pick<RenderQuality, 'models' | 'postProcessing' | 'nightLightPool'>): void {
    this.rich = quality.models;
    this.share = quality.models && !this.calm ? 1 : this.looks.visuals.few_motes;
    this.lit = quality.nightLightPool > 0 && !this.calm;
    this.gain = fxGainOf(quality);
  }

  /** Something is on the screen or on its way there. */
  get busy(): boolean {
    return (
      this.lasting.size > 0 ||
      this.marks.busy ||
      this.motes.busy ||
      this.ribbons.busy ||
      this.shining
    );
  }

  /** Places taken in the pools (tests, debug). */
  get counts(): { marks: number; motes: number; ribbons: number; lasting: number } {
    return {
      marks: this.marks.count,
      motes: this.motes.count,
      ribbons: this.ribbons.count,
      lasting: this.lasting.size,
    };
  }

  /** Plays a look once at a body. */
  play(look: ReadyLook | null, body: Body, nowMs: number, options: PlayOptions = {}): void {
    if (!look) return;
    const nowS = this.clock(nowMs);
    for (const ready of look.layers) this.add(ready, body, null, nowS, nowS, options);
  }

  /** Plays a look from one body to another; answers how long it is on the way (s). */
  fly(
    look: ReadyLook | null,
    from: Body,
    to: Body,
    nowMs: number,
    options: PlayOptions = {},
  ): number {
    if (!look) return 0;
    const nowS = this.clock(nowMs);
    const metres = Math.hypot(to.x - from.x, to.z - from.z);
    const flightS = Math.max(flightSeconds(metres, this.looks.visuals.flight), options.leastS ?? 0);
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    for (const ready of look.layers)
      this.add(ready, from, { to, flightS }, nowS, nowS, { ...options, heading });
    return flightS + (options.delayS ?? 0);
  }

  /** Plays a look until `end(key)`; the same key again changes nothing while the look is the same. */
  begin(
    key: string,
    look: ReadyLook | null,
    body: Body,
    nowMs: number,
    options: PlayOptions = {},
  ): void {
    if (this.lasting.get(key)?.look === look) return;
    this.end(key, nowMs);
    if (!look) return;
    if (this.lasting.size >= MAX_LASTING) this.end(this.lasting.keys().next().value!, nowMs);
    const nowS = this.clock(nowMs);
    const { entityId = null, heading = 0, castS = 0 } = options;
    const one: Lasting = {
      key,
      look,
      entityId,
      heading,
      body,
      marks: [],
      ribbons: [],
      due: look.layers.map(({ layer }) => {
        const again = layer.as === 'light' ? undefined : layer.every_s;
        return again === undefined ? Infinity : nowS + ('delay_s' in layer ? layer.delay_s : 0);
      }),
    };
    this.lasting.set(key, one);
    for (const ready of look.layers) {
      const { layer } = ready;
      if (layer.as !== 'light' && layer.every_s !== undefined) continue;
      this.add(ready, body, null, nowS, nowS, { ...options, castS }, one);
    }
  }

  /** What lasts goes out. */
  end(key: string, nowMs: number): void {
    const one = this.lasting.get(key);
    if (!one) return;
    this.lasting.delete(key);
    const nowS = this.clock(nowMs);
    for (const { place, outS } of one.marks) this.marks.release(place, nowS, outS);
    for (const { place, outS } of one.ribbons) {
      this.ribbons.release(place, nowS, outS);
      const carrier = this.carriers.find(({ entityId }) => entityId === one.entityId);
      if (carrier?.endS === Infinity && !this.holds(one.entityId)) carrier.endS = nowS + CARRY_ON_S;
    }
  }

  /** Something that lasts still hangs on this body. */
  private holds(entityId: number | null): boolean {
    for (const one of this.lasting.values()) {
      if (one.entityId === entityId && one.ribbons.length > 0) return true;
    }
    return false;
  }

  has(key: string): boolean {
    return this.lasting.has(key);
  }

  /** Every frame. Costs nothing while nothing plays. */
  update(nowMs: number, bodyOf: BodyOf): void {
    if (!this.busy) return;
    const nowS = this.clock(nowMs);
    this.uniforms.uTime.value = nowS;
    const { day, gain } = fxLightNow(this.gain);
    this.uniforms.uDay.value = day;
    this.uniforms.uGain.value = gain;
    for (const one of this.lasting.values()) this.last(one, nowS, bodyOf);
    for (let i = 1; i < this.carriers.length; i += 1) {
      const carrier = this.carriers[i]!;
      if (carrier.entityId < 0) continue;
      if (carrier.endS <= nowS) carrier.entityId = -1;
      else {
        const body = bodyOf(carrier.entityId);
        if (!body) continue;
        this.uniforms.uCarried.value[i]!.set(
          body.x - carrier.x,
          body.y - carrier.y,
          body.z - carrier.z,
        );
      }
    }
    this.marks.update(nowS);
    this.ribbons.update(nowS);
    this.motes.update(nowS);
    this.shine(nowS);
  }

  /** Nothing plays any more (another room, leaving the world). */
  clear(): void {
    this.lasting.clear();
    this.marks.clear();
    this.motes.clear();
    this.ribbons.clear();
    for (const carrier of this.carriers) carrier.entityId = -1;
    this.lights.forEach((light, i) => {
      light.lifeS = 0;
      FLASH_LIGHTS[i]!.intensity = 0;
    });
  }

  dispose(): void {
    this.clear();
    this.marks.dispose();
    this.motes.dispose();
    this.ribbons.dispose();
    this.uniforms.uRunes.value.dispose();
    this.group.removeFromParent();
  }

  // --- one layer ---------------------------------------------------------------------------------

  private clock(nowMs: number): number {
    if (!this.busy) {
      this.zeroMs = nowMs;
      for (const carrier of this.carriers) carrier.entityId = -1;
    }
    this.nowS = (nowMs - this.zeroMs) / 1000;
    return this.nowS;
  }

  private random(): number {
    // Park–Miller: the same fight looks the same in a photo.
    this.seed = (this.seed * 48271) % 2147483647;
    return this.seed / 2147483647;
  }

  private between([from, to]: readonly [number, number]): number {
    return from + (to - from) * this.random();
  }

  private add(
    ready: ReadyLayer,
    body: Body,
    way: { readonly to: Body; readonly flightS: number } | null,
    nowS: number,
    fromS: number,
    options: PlayOptions,
    lasting?: Lasting,
  ): void {
    const { layer } = ready;
    if (layer.as !== 'light' && layer.rich && !this.rich) return;
    const bornS = fromS + layer.delay_s + (options.delayS ?? 0);
    const color = options.color ?? ready.color;
    const deep = options.color ?? ready.deep;
    const size = Math.min(Math.max(body.radius / USUAL_RADIUS_M, SIZES[0]), SIZES[1]);
    if (layer.as === 'mark')
      this.mark(layer, color, deep, body, size, nowS, bornS, options, lasting);
    else if (layer.as === 'motes') this.cloud(layer, color, body, way, size, nowS, bornS, options);
    else if (layer.as === 'ribbon')
      this.ribbon(layer, color, deep, body, way, size, nowS, bornS, options, lasting);
    else if (this.lit) {
      const { height_m, intensity, life_s } = layer;
      const target = way ? way.to : body;
      this.light(target.x, target.y + height_m, target.z, color, intensity, bornS, life_s);
    }
  }

  private readonly oneMark: Mark = {
    x: 0, y: 0, z: 0, radiusM: 1, bornS: 0, lifeS: 1, outS: 0, writeS: 0, draw: 'flash', heading: 0, spin: 0, seed: 0,
    r: 1, g: 1, b: 1, r2: 1, g2: 1, b2: 1, strength: 1, solid: 0,
  }; // prettier-ignore

  private markTo(light: Color, deep: Color, strength: number, solid: number): Mark {
    const mark = this.oneMark;
    mark.r = light.r;
    mark.g = light.g;
    mark.b = light.b;
    mark.r2 = deep.r;
    mark.g2 = deep.g;
    mark.b2 = deep.b;
    mark.strength = strength;
    mark.solid = solid;
    mark.seed = this.random();
    return mark;
  }

  private mark(
    layer: FxMarkLayer,
    light: Color,
    deep: Color,
    body: Body,
    size: number,
    nowS: number,
    bornS: number,
    options: PlayOptions,
    lasting?: Lasting,
  ): void {
    if (this.calm && layer.draw === 'wave') return;
    const held = layer.hold && lasting !== undefined;
    const mark = this.markTo(light, deep, layer.strength, layer.solid);
    mark.x = body.x;
    mark.y = body.y;
    mark.z = body.z;
    mark.radiusM = layer.radius_m * size;
    mark.bornS = bornS;
    mark.lifeS = held ? Infinity : layer.life_s;
    mark.outS = held ? 0 : layer.out_s;
    mark.writeS = layer.write_s === 'cast' ? (options.castS ?? 0) : layer.write_s;
    mark.draw = layer.draw;
    mark.heading = options.heading ?? 0;
    mark.spin = this.calm ? 0 : layer.spin_dps * RAD;
    const place = this.marks.add(mark, nowS);
    if (held) lasting.marks.push({ place, outS: layer.out_s });
  }

  private readonly oneMote: Mote = {
    x: 0, y: 0, z: 0, bornS: 0, dx: 0, dz: 0, vx: 0, vy: 0, vz: 0, lifeS: 1, gravity: 0, drag: 0, swirl: 0, gathers: false,
    size0: 0, size1: 0, draw: 'glow', seed: 0, r: 1, g: 1, b: 1, strength: 1, solid: 0, lit: false, groundY: 0, carrier: 0,
  }; // prettier-ignore

  private cloud(
    layer: FxMotesLayer,
    color: Color,
    body: Body,
    way: { readonly to: Body; readonly flightS: number } | null,
    size: number,
    nowS: number,
    bornS: number,
    options: PlayOptions,
  ): void {
    const mote = this.oneMote;
    const heading = options.heading ?? 0;
    const [forwardX, forwardZ] = [Math.sin(heading), Math.cos(heading)];
    mote.x = body.x;
    mote.z = body.z;
    mote.y = body.y + 0.06;
    if (layer.from === 'body') mote.y = body.y + body.top * 0.52;
    else if (layer.from === 'head') mote.y = body.y + body.top + 0.12;
    else if (layer.from === 'hand') {
      mote.y = body.y + body.top * HAND.height;
      mote.x += forwardX * HAND.forwardM;
      mote.z += forwardZ * HAND.forwardM;
    }
    // Struck: on the side the blow came from.
    if (options.struck && layer.from === 'body') {
      mote.x -= forwardX * body.radius * 0.7;
      mote.z -= forwardZ * body.radius * 0.7;
    }
    const carrier = layer.follow ? this.carrierOf(options.entityId, body, nowS) : 0;
    if (carrier > 0) {
      const moved = this.uniforms.uCarried.value[carrier]!;
      mote.x -= moved.x;
      mote.y -= moved.y;
      mote.z -= moved.z;
    }
    const count = Math.max(1, Math.round(layer.count * this.share));
    const gathers = layer.way === 'in';
    mote.draw = layer.draw;
    mote.gathers = gathers;
    mote.gravity = layer.gravity;
    mote.drag = layer.drag;
    mote.swirl = this.calm ? 0 : layer.swirl_dps * RAD;
    mote.strength = layer.strength;
    mote.solid = layer.solid;
    mote.lit = layer.tint === 'matter';
    mote.r = color.r;
    mote.g = color.g;
    mote.b = color.b;
    mote.groundY = body.y - (carrier > 0 ? this.uniforms.uCarried.value[carrier]!.y : 0);
    mote.carrier = carrier;
    let endS = nowS;
    const along = layer.way === 'along';
    const across = layer.way === 'across' ? way : null;
    for (let i = 0; i < count; i += 1) {
      const angle =
        layer.way === 'front'
          ? heading + (this.random() - 0.5) * 1.5
          : ((i + this.random() * 0.8) / count) * TURN;
      const [x, z] = [Math.sin(angle), Math.cos(angle)];
      const away = this.between(layer.spread_m) * size;
      const speed = this.between(layer.speed_mps) * size;
      mote.dx = x * away;
      mote.dz = z * away;
      mote.vx = x * speed;
      mote.vz = z * speed;
      mote.vy = this.between(layer.up_mps);
      mote.lifeS = this.between(layer.life_s);
      mote.bornS = bornS;
      if (along) {
        // Metres of the line, not of the body.
        const [from, to] = layer.spread_m;
        const ahead = from + ((to - from) * (i + this.random())) / count;
        const aside = (this.random() * 2 - 1) * layer.aside_m;
        mote.dx = forwardX * ahead + forwardZ * aside;
        mote.dz = forwardZ * ahead - forwardX * aside;
        if (layer.along_mps > 0) mote.bornS += ahead / layer.along_mps;
      }
      if (across && across.flightS > 0) {
        // Thrown so that it falls into the arms of the other one just when it is there.
        const { flightS, to } = across;
        mote.vx = (to.x - mote.x - mote.dx) / flightS;
        mote.vz = (to.z - mote.z - mote.dz) / flightS;
        const rises = to.y + to.top * HAND.height - mote.y;
        mote.vy = rises / flightS + 0.5 * layer.gravity * flightS;
        mote.lifeS = flightS;
      }
      const grain = across ? 1 : 0.75 + 0.5 * this.random();
      mote.size0 = layer.size_m[0] * grain * (layer.draw === 'shell' ? size / grain : 1);
      mote.size1 = layer.size_m[1] * grain * (layer.draw === 'shell' ? size / grain : 1);
      mote.seed = this.random();
      this.motes.add(mote, nowS);
      endS = Math.max(endS, mote.bornS + mote.lifeS);
    }
    if (carrier > 0) this.carriers[carrier]!.endS = Math.max(this.carriers[carrier]!.endS, endS);
  }

  private readonly oneRibbon: Ribbon = {
    draw: 'slash', x: 0, y: 0, z: 0, toX: 0, toY: 0, toZ: 0, bornS: 0, lifeS: 1, outS: 0, radiusM: 1, widthM: 0.2, heightM: 1,
    sweep: 0, tilt: 0, heading: 0, phase: 0, seed: 0, r: 1, g: 1, b: 1, r2: 1, g2: 1, b2: 1, strength: 1, solid: 0, carrier: 0,
  }; // prettier-ignore

  private ribbon(
    layer: FxRibbonLayer,
    light: Color,
    deep: Color,
    body: Body,
    way: { readonly to: Body; readonly flightS: number } | null,
    size: number,
    nowS: number,
    bornS: number,
    options: PlayOptions,
    lasting?: Lasting,
  ): void {
    if (this.calm && layer.draw === 'helix') return;
    const held = layer.hold && lasting !== undefined;
    const band = this.oneRibbon;
    const heading = options.heading ?? 0;
    const carrier = layer.follow ? this.carrierOf(options.entityId, body, nowS) : 0;
    const moved = this.uniforms.uCarried.value[carrier]!;
    band.draw = layer.draw;
    band.x = body.x - moved.x;
    band.y = body.y - moved.y;
    band.z = body.z - moved.z;
    // The cut of whoever was struck is on the side the blow came from.
    band.heading = options.struck ? heading + Math.PI : heading;
    band.bornS = bornS;
    band.lifeS = held ? Infinity : layer.life_s;
    band.outS = held ? 0 : layer.out_s;
    band.radiusM = layer.radius_m * size;
    band.widthM = layer.width_m;
    band.heightM = layer.height_m;
    band.sweep = layer.sweep_deg * RAD;
    band.tilt = layer.tilt_deg * RAD;
    band.carrier = carrier;
    band.r = light.r;
    band.g = light.g;
    band.b = light.b;
    band.r2 = deep.r;
    band.g2 = deep.g;
    band.b2 = deep.b;
    band.strength = layer.strength;
    band.solid = layer.solid;
    if (layer.draw === 'slash') band.y += body.top * 0.52;
    else if (layer.draw === 'helix') band.heightM = layer.height_m * (body.top / 1.9);
    else if (layer.draw === 'bolt') {
      const { to, flightS } = way ?? { to: body, flightS: 0.1 };
      band.x += Math.sin(heading) * HAND.forwardM;
      band.y += body.top * HAND.height;
      band.z += Math.cos(heading) * HAND.forwardM;
      band.toX = to.x;
      band.toY = to.y + to.top * 0.52;
      band.toZ = to.z;
      band.lifeS = Math.max(flightS, 0.05) + layer.out_s;
      band.radiusM = layer.radius_m;
      // At arm's length there is no room for a bow.
      band.heightM *= Math.min(Math.hypot(to.x - body.x, to.z - body.z) / FULL_BOW_M, 1);
    }
    for (let i = 0; i < layer.count; i += 1) {
      band.seed = this.random();
      if (layer.draw === 'slash') {
        // Claws: one over the other, not all at once.
        const row = i - (layer.count - 1) / 2;
        band.phase = 0;
        band.radiusM = layer.radius_m * size - Math.abs(row) * 0.05;
        band.y = body.y - moved.y + body.top * 0.52 + row * layer.height_m;
        band.bornS = bornS + i * 0.02;
      } else
        band.phase = (i / layer.count) * TURN + (layer.draw === 'helix' ? band.seed * TURN : 0);
      const place = this.ribbons.add(band, nowS);
      if (held) lasting.ribbons.push({ place, outS: layer.out_s });
    }
    if (carrier > 0) {
      const one = this.carriers[carrier]!;
      one.endS = Math.max(one.endS, held ? Infinity : bornS + layer.life_s + 0.1);
    }
  }

  // --- what lasts, who carries, light ----------------------------------------------------------------

  private last(one: Lasting, nowS: number, bodyOf: BodyOf): void {
    if (one.entityId !== null) {
      const body = bodyOf(one.entityId);
      // Out of sight: it waits for its end.
      if (!body) return;
      one.body = body;
      for (const { place } of one.marks) this.marks.move(place, body.x, body.y, body.z);
    }
    for (let i = 0; i < one.due.length; i += 1) {
      if (one.due[i]! > nowS) continue;
      const ready = one.look.layers[i]!;
      const { layer } = ready;
      if (layer.as === 'light' || layer.every_s === undefined) continue;
      one.due[i] = nowS + layer.every_s;
      this.add(ready, one.body, null, nowS, nowS - layer.delay_s, this.againOf(one));
    }
  }

  private readonly again: PlayOptions = {};
  private againOf({ entityId, heading }: Lasting): PlayOptions {
    this.again.heading = heading;
    if (entityId === null) delete this.again.entityId;
    else this.again.entityId = entityId;
    return this.again;
  }

  /** Index of who carries, 0 = nobody can: it stays where it was born. */
  private carrierOf(entityId: number | undefined, body: Body, nowS: number): number {
    if (entityId === undefined) return 0;
    let free = 0;
    for (let i = 1; i < this.carriers.length; i += 1) {
      const carrier = this.carriers[i]!;
      if (carrier.entityId === entityId) {
        this.uniforms.uCarried.value[i]!.set(
          body.x - carrier.x,
          body.y - carrier.y,
          body.z - carrier.z,
        );
        return i;
      }
      if (carrier.entityId < 0 && free === 0) free = i;
    }
    if (free === 0) return 0;
    const carrier = this.carriers[free]!;
    carrier.entityId = entityId;
    carrier.x = body.x;
    carrier.y = body.y;
    carrier.z = body.z;
    carrier.endS = nowS;
    this.uniforms.uCarried.value[free]!.set(0, 0, 0);
    return free;
  }

  private get shining(): boolean {
    for (const { lifeS } of this.lights) if (lifeS > 0) return true;
    return false;
  }

  /** The lamp whose light is weakest now is lent out. */
  private light(
    x: number,
    y: number,
    z: number,
    color: Color,
    intensity: number,
    bornS: number,
    lifeS: number,
  ): void {
    let weakest = 0;
    for (let i = 1; i < this.lights.length; i += 1) {
      if (this.levelOf(i) < this.levelOf(weakest)) weakest = i;
    }
    if (this.levelOf(weakest) > intensity) return;
    Object.assign(this.lights[weakest]!, { bornS, lifeS, intensity });
    const lamp = FLASH_LIGHTS[weakest]!;
    lamp.x = x;
    lamp.y = y;
    lamp.z = z;
    lamp.color.copy(color);
    lamp.intensity = 0;
  }

  private levelOf(index: number): number {
    const { bornS, lifeS, intensity } = this.lights[index]!;
    if (lifeS <= 0) return 0;
    const share = (this.nowS - bornS) / lifeS;
    if (share < 0) return intensity;
    return share >= 1 ? 0 : intensity * Math.min(share * 8, 1) * (1 - share) * (1 - share);
  }

  private shine(nowS: number): void {
    const night = 1 - (1 - NIGHT_FLASH) * Math.min(1, nightLightLevel());
    for (let i = 0; i < this.lights.length; i += 1) {
      const light = this.lights[i]!;
      if (light.lifeS <= 0) continue;
      const over = nowS - light.bornS >= light.lifeS;
      FLASH_LIGHTS[i]!.intensity = over || nowS < light.bornS ? 0 : this.levelOf(i) * night;
      if (over) light.lifeS = 0;
    }
  }
}
