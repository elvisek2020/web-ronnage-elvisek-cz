/**
 * PV1 „Naslouchač“ (docs/milestones/HN-PV1.md §11, Podvěží §6): the stag of the forest cut out of grey stone. The body is that of an ordinary creature (`CreatureFigure`) with
 * another surface: grain, layers and moss, and cracks full of light while every blow counts (`skin-state.ts`). He turns to stone wherever he has nothing to do with his
 * legs: while he listens, on his place before the fight, and at its end.
 */
import { Color, Group, type Material, MeshLambertMaterial, Vector3 } from 'three';
import { CreatureFigure, type CreatureFigureOptions } from './creature-figure';
import { emberUniforms, patchEmberBody, type EmberUniforms } from './ember-body';
import { emberOf } from './ember-state';
import type { MobBody } from './mob-body';
import { seamLight, skinOf } from './skin-state';
import { isCalm } from './wardrobe/breath';

const LIGHT = new Color('#b4ffe2');
/** Its shader counts per metre of a grown person; the grain of a statue is coarser than cloth. */
const GRAIN_M = 1.35;
/** On his knees: how far he leans and sinks (radians, share of his height), and how fast (1/s). */
const KNEELS = { ahead: 0.24, down: 0.17, rate: 3.4 } as const;
/** Beaten he stands there as stone, then he is gone (s; the server keeps him for 4 s). */
const STILL_S = 3.1;
const OUT_S = 0.8;
/** So long the stone needs to begin to walk (ms). */
const WAKES_MS = 2_200;

/** What of the stone shines by itself, whatever the hour: a little always, or at night nobody would see that he stands still; and a pale edge while he listens. */
const OWN = { always: 0.32, listens: 0.42, edge: 0.5, rate: 3 } as const;
/** So far he lifts his head to listen (radians). */
const LISTENS_UP = 0.13;

const COLOR = '#include <color_fragment>';
const COMMON = '#include <common>';
const EMISSIVE = '#include <emissivemap_fragment>';

export interface StoneUniforms {
  /** Share of its own colour the stone gives off by itself. */
  readonly uStoneOwn: { value: number };
  /** 0-1: the pale edge of one who listens. */
  readonly uStoneEdge: { value: number };
}

/** Injects the stone into a Lambert fragment shader that has the places of `emberShader` already. Pure; throws when three moved the chunk. */
export function stoneShader(fragmentShader: string): string {
  for (const chunk of [COMMON, COLOR, EMISSIVE])
    if (!fragmentShader.includes(chunk)) throw new Error(`stone body: chunk ${chunk} missing`);
  const shines = `${EMISSIVE}
{
  float stoneRim = pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 2.2 );
  totalEmissiveRadiance += diffuseColor.rgb * uStoneOwn + vec3( 0.62, 0.86, 0.80 ) * stoneRim * uStoneEdge;
}`;
  const own = fragmentShader
    .replace(COMMON, `${COMMON}\nuniform float uStoneOwn;\nuniform float uStoneEdge;`)
    .replace(EMISSIVE, shines);
  return own.replace(
    COLOR,
    `${COLOR}
{
  vec3 stoneAt = vEmberRest;
  float stoneOwn = dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) );
  float stoneBig = emberNoise( stoneAt * 2.3 + 9.0 );
  float stoneMid = emberNoise( stoneAt * 7.0 + 4.0 );
  float stoneFine = emberNoise( stoneAt * 31.0 );
  // Layers, a little bent, as it was cut out of the rock.
  float stoneLayer = abs( fract( stoneAt.y * 5.0 + stoneBig * 1.6 ) - 0.5 ) * 2.0;
  float stoneTone = 0.27 + 0.15 * ( stoneBig - 0.5 ) + 0.13 * ( stoneMid - 0.5 ) + 0.12 * ( stoneFine - 0.5 );
  stoneTone += 0.05 * smoothstep( 0.0, 0.25, stoneLayer ) - 0.05;
  stoneTone += 0.05 * ( clamp( sqrt( stoneOwn ) * 1.6, 0.0, 1.0 ) - 0.5 );
  stoneTone *= 1.0 - 0.45 * smoothstep( 0.70, 0.84, stoneMid ) * smoothstep( 0.45, 0.6, stoneFine );
  vec3 stoneColor = mix( vec3( 0.80, 0.86, 0.92 ), vec3( 1.0, 0.97, 0.90 ), stoneBig ) * stoneTone;
#ifdef FLAT_SHADED
  float stoneUp = 0.5;
#else
  float stoneUp = inverseTransformDirection( normalize( vNormal ), viewMatrix ).y;
#endif
  float stoneMoss = smoothstep( 0.62, 0.86, emberNoise( stoneAt * 3.4 + 21.0 ) + 0.34 * stoneUp );
  stoneColor = mix( stoneColor, vec3( 0.10, 0.15, 0.065 ) * ( 0.7 + 0.8 * stoneFine ), stoneMoss * 0.8 );
  diffuseColor.rgb = stoneColor;
}`,
  );
}

function patchStone(materials: readonly Material[], uniforms: StoneUniforms): void {
  for (const material of materials) {
    if (!(material instanceof MeshLambertMaterial) || material.userData.stone === true) continue;
    material.userData.stone = true;
    const before = material.onBeforeCompile.bind(material);
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      before(shader, renderer);
      shader.fragmentShader = stoneShader(shader.fragmentShader);
      Object.assign(shader.uniforms, uniforms);
    };
    material.customProgramCacheKey = () => `${key}|stone`;
    material.needsUpdate = true;
  }
}

export interface StoneStagOptions extends CreatureFigureOptions {
  /** Entity; absent = the statue on its place, or one that waits out of sight. */
  readonly id?: number;
}

const at = new Vector3();
const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

export class StoneStag implements MobBody {
  readonly root = new Group();
  private readonly creature: CreatureFigure;
  private readonly ember: EmberUniforms = emberUniforms();
  private readonly stone: StoneUniforms = {
    uStoneOwn: { value: OWN.always },
    uStoneEdge: { value: 0 },
  };
  private readonly calm = isCalm();
  /** 0-1: he listens. */
  private hears = 0;
  private light = 0;
  private down = 0;
  private endedAtMs: number | null = null;
  private seen = false;
  private old = false;

  constructor(
    model: string,
    color: string,
    private readonly options: StoneStagOptions,
  ) {
    this.creature = new CreatureFigure(model, color, {
      ...options,
      prepareMaterials: (materials, heightM) => {
        patchEmberBody(materials, {
          ...this.ember,
          uEmberGrain: { value: GRAIN_M / Math.max(heightM, 1e-3) },
        });
        patchStone(materials, this.stone);
      },
    });
    this.root.add(this.creature.root);
    this.ember.uEmberHem.value.copy(LIGHT);
  }

  get height(): number {
    return this.creature.height;
  }

  get radius(): number {
    return this.creature.radius;
  }

  get modelShown(): boolean {
    return this.creature.modelShown;
  }

  get bodyShown(): boolean {
    return this.creature.bodyShown;
  }

  get animated(): boolean {
    return this.creature.animated;
  }

  get out(): boolean {
    return this.endedAtMs !== null && !this.creature.root.visible;
  }

  setModels(enabled: boolean): void {
    this.creature.setModels(enabled);
  }

  setCastShadow(cast: boolean): void {
    this.creature.setCastShadow(cast);
  }

  attack(nowMs: number): void {
    if (this.endedAtMs === null) this.creature.attack(nowMs);
  }

  hit(nowMs: number, landsMs = nowMs): void {
    if (this.endedAtMs === null) this.creature.hit(nowMs, landsMs);
  }

  setDead(dead: boolean, nowMs: number): void {
    if (!dead) {
      this.seen = true;
      this.endedAtMs = null;
      this.creature.root.visible = true;
    } else if (this.endedAtMs === null) {
      this.endedAtMs = nowMs;
      this.old = !this.seen;
    }
  }

  update(
    dtS: number,
    nowMs: number,
    walkedM: number,
    moving: boolean,
    scale: number,
    full: boolean,
  ): void {
    const { creature, ember, endedAtMs, options } = this;
    const id = options.id;
    const skin = skinOf(id ?? 0);
    const { kneelsUntilMs, risesAtMs } = emberOf(id ?? 0);
    const ended = endedAtMs === null ? null : (nowMs - endedAtMs) / 1000;
    const goes = ended === null ? 0 : this.old ? 1 : clamp01((ended - STILL_S) / OUT_S);
    creature.root.visible = goes < 1;
    const wakes =
      risesAtMs === null ? 1 : clamp01((nowMs - risesAtMs - WAKES_MS / 2) / (WAKES_MS / 2));
    // A statue: not a hair of it moves.
    const isStill = id === undefined || skin.listens || ended !== null;
    creature.update(
      isStill ? 0 : dtS * wakes,
      nowMs,
      isStill ? 0 : walkedM,
      moving && !isStill,
      scale,
      full,
    );
    const kneels = ended !== null || nowMs < kneelsUntilMs ? 1 : 0;
    this.down += (kneels - this.down) * Math.min(dtS * KNEELS.rate, 1);
    // Statues listen too, but only one that fights has somebody to listen to.
    this.hears +=
      ((skin.listens && ended === null ? 1 : 0) - this.hears) * Math.min(dtS * OWN.rate, 1);
    creature.root.rotation.x = this.down * KNEELS.ahead - this.hears * LISTENS_UP;
    this.stone.uStoneOwn.value = OWN.always + (OWN.listens - OWN.always) * this.hears;
    this.stone.uStoneEdge.value = OWN.edge * this.hears;
    creature.root.position.y = -this.down * KNEELS.down * creature.height;

    this.light = seamLight(this.light, skin, nowMs, dtS, this.calm);
    ember.uEmberFoot.value = this.root.getWorldPosition(at).y;
    ember.uEmberTall.value = creature.height * scale;
    ember.uEmberTime.value += this.calm ? 0 : dtS;
    ember.uEmberHeat.value = this.light;
    ember.uEmberVein.value.copy(LIGHT).multiplyScalar(this.light * 1.05);
    ember.uEmberGone.value = goes;
  }

  dispose(): void {
    this.creature.dispose();
    this.root.removeFromParent();
  }
}
