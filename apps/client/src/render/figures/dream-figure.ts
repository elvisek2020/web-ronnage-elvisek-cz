/**
 * V1 (docs/milestones/V1.md §7, design §5.4): what gets up out of the warm ground. A dream borrows the body of an ordinary creature (`CreatureFigure`), but it is
 * black cinder with the glow in its seams (the shader of the guardian, `ember-body.ts`), it carries on its back the thing it dreams of, and settled it does not fall:
 * it goes out from the feet up, and only the thing is left on the ground. The server calls it dead as ever.
 */
import { Color, Group, type Material, Mesh, type BufferGeometry, Vector3 } from 'three';
import { PropSink, type Point } from '../town/prop-sink';
import { CreatureFigure, type CreatureFigureOptions } from './creature-figure';
import { emberUniforms, patchEmberBody, type EmberUniforms } from './ember-body';
import { emberOf } from './ember-state';
import type { MobBody } from './mob-body';
import type { DreamLook, DreamThing } from './mob-dream';
import { plain, roofMaterial } from './roofs';

/** What `characters.yaml` says of a fire that goes out (`people.fade`). */
type Fade = Readonly<
  Record<'kneel_s' | 'out_s' | 'rise_s', number> & Record<'vein' | 'vein_late' | 'hem', string>
>;

/** Black, with a last trace of the coat. */
const CINDER = new Color('#4a4648');
/** Its shader counts folds per metre of a grown person: a small body gets as many as that. */
const PERSON_M = 1.8;
/** It is as calm as the first phase of the guardian, never as cold. */
const LEAST_HEAT = 0.35;
const HEAT_RATE = 0.8;
/** It sinks a little and lays its head down before it goes out (radians, share of its height). */
const TIRES = { ahead: 0.14, down: 0.12 } as const;

/** The bone it lies on, from there (m, looking along +z), and its place on the body without bones. */
const CARRIED_AT = { bone: 'Torso2', up: 0.14, back: -0.02 } as const;
/** It falls from the back in this time and rolls over (s). */
const DROPS_S = 0.42;

const shapes = new Map<DreamThing, BufferGeometry>();
/** Bigger than life: it has to be known from the height of the camera. */
const THING_SCALE = 0.86;
const HEIGHTS: Readonly<Record<DreamThing, number>> = { bowl: 0.18 };

/** The small bowl of Blanka: pale wood with one turquoise line, the only thing on it that never burned. */
function bowl(sink: PropSink): void {
  const bright = { noAo: true, glow: 0.3, segments: 14 };
  sink.lathe(
    [
      [0.001, 0],
      [0.1, 0],
      [0.12, 0.03],
      [0.215, 0.13],
      [0.23, 0.18],
      [0.2, 0.18],
      [0.18, 0.13],
      [0.08, 0.05],
      [0.001, 0.045],
    ],
    [0, 0, 0],
    0xd8b483,
    bright,
  );
  sink.cyl(0.228, 0.219, 0.022, [0, 0.142, 0], 0x4fb7a8, { ...bright, open: true });
}

function shapeOf(thing: DreamThing): BufferGeometry {
  let geometry = shapes.get(thing);
  if (!geometry) {
    const sink = new PropSink();
    sink.place(0, 0, 0, 0, 0.27);
    bowl(sink);
    geometry = plain(sink.build()!);
    shapes.set(thing, geometry);
  }
  return geometry;
}

export interface DreamFigureOptions extends CreatureFigureOptions {
  readonly look: DreamLook;
  /** Entity: what its fire does is said by `emberOf`; absent = one that waits out of sight. */
  readonly id?: number;
}

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);
const at = new Vector3();
const late = new Color();

export class DreamFigure implements MobBody {
  readonly root = new Group();
  private readonly creature: CreatureFigure;
  private readonly ember: EmberUniforms = emberUniforms();
  private readonly thing: Mesh | null;
  /** It goes out since then; `old` = nobody saw it standing. */
  private fading: { readonly atMs: number; readonly old: boolean } | null = null;
  private seen = false;
  /** Where the thing fell from. */
  private fellFrom: Point | null = null;

  constructor(
    model: string,
    color: string,
    private readonly options: DreamFigureOptions,
  ) {
    const { look } = options;
    this.creature = new CreatureFigure(model, color, {
      ...options,
      prepareMaterials: (materials, heightM) => this.burnDown(materials, heightM),
    });
    this.root.add(this.creature.root);
    this.thing = look.thing ? new Mesh(shapeOf(look.thing), roofMaterial()) : null;
    if (this.thing) {
      this.thing.name = `dream:${look.thing}`;
      this.thing.scale.setScalar(THING_SCALE);
      this.thing.castShadow = true;
      this.root.add(this.thing);
    }
  }

  get height(): number {
    const { thing } = this.options.look;
    return this.creature.height + (thing ? HEIGHTS[thing] : 0);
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

  /** Nothing is left to click on. */
  get out(): boolean {
    return this.fading !== null && !this.creature.root.visible;
  }

  setModels(enabled: boolean): void {
    this.creature.setModels(enabled);
  }

  setCastShadow(cast: boolean): void {
    this.creature.setCastShadow(cast);
    if (this.thing) this.thing.castShadow = cast;
  }

  attack(nowMs: number): void {
    if (!this.fading) this.creature.attack(nowMs);
  }

  hit(nowMs: number, landsMs = nowMs): void {
    if (!this.fading) this.creature.hit(nowMs, landsMs);
  }

  setDead(dead: boolean, nowMs: number): void {
    if (!dead) {
      this.seen = true;
      this.fading = null;
      this.fellFrom = null;
      this.creature.root.visible = true;
    } else this.fading ??= { atMs: nowMs, old: !this.seen };
  }

  update(
    dtS: number,
    nowMs: number,
    walkedM: number,
    moving: boolean,
    scale: number,
    full: boolean,
  ): void {
    const { creature, ember, fading } = this;
    const fade: Fade | undefined = this.options.catalog?.visuals.characters.people?.fade;
    const outS = fading ? (nowMs - fading.atMs) / 1000 : 0;
    const tires = fading && fade ? clamp01(outS / fade.kneel_s) : Number(fading !== null);
    const goes = fading ? clamp01(fade ? (outS - fade.kneel_s) / fade.out_s : 1) : 0;
    const { heat, risesAtMs } = emberOf(this.options.id ?? 0);
    const comes =
      risesAtMs === null || fading || !fade
        ? 1
        : clamp01((nowMs - risesAtMs) / (fade.rise_s * 1000));
    const gone = fading !== null && (fading.old || goes >= 1);
    creature.root.visible = !gone;
    creature.update(dtS, nowMs, walkedM, moving && !fading, scale, full);
    creature.root.rotation.x = tires * TIRES.ahead;
    creature.root.position.y = -tires * TIRES.down * creature.height;

    ember.uEmberFoot.value = this.root.getWorldPosition(at).y;
    ember.uEmberTall.value = creature.height * scale;
    ember.uEmberTime.value += dtS;
    const wanted = LEAST_HEAT + (1 - LEAST_HEAT) * heat;
    ember.uEmberHeat.value += (wanted - ember.uEmberHeat.value) * Math.min(dtS * HEAT_RATE, 1);
    ember.uEmberRises.value = comes < 1 ? 1 : 0;
    ember.uEmberGone.value = comes < 1 ? comes : goes;
    if (fade) {
      ember.uEmberVein.value.set(fade.vein).lerp(late.set(fade.vein_late), ember.uEmberHeat.value);
      ember.uEmberHem.value.set(fade.hem);
    }
    this.carry(outS - (fade?.kneel_s ?? 0) - (fade?.out_s ?? 0) * 0.45, comes);
  }

  dispose(): void {
    this.creature.dispose();
    this.root.removeFromParent();
  }

  /** On its back, or since `dropS` on its way to the ground, where it stays. */
  private carry(dropS: number, comes: number): void {
    const { creature, fading, thing } = this;
    if (!thing) return;
    // It comes up with the back that carries it.
    thing.visible = creature.bodyShown && comes > 0.72 && fading?.old !== true;
    const back = this.backOf();
    if (!fading || dropS <= 0) {
      thing.position.set(back[0], back[1], back[2]);
      thing.rotation.set(0.08, 0, 0.05);
      return;
    }
    const from = (this.fellFrom ??= back);
    const falls = clamp01(dropS / DROPS_S);
    thing.position.set(
      from[0] + 0.26 * falls,
      from[1] * (1 - falls * falls) + 0.02,
      from[2] + 0.1 * falls,
    );
    // It settles with a wobble, the right way up.
    const wobble = Math.exp(-Math.max(dropS - DROPS_S, 0) * 5) * Math.sin(dropS * 19);
    thing.rotation.set(0.08 + 0.3 * wobble, falls * 0.9, 0.05 - 0.35 * wobble);
  }

  private backOf(): Point {
    const { creature, root } = this;
    const bone = creature.boneOf(CARRIED_AT.bone);
    if (!bone) return [0, creature.height * 0.78, CARRIED_AT.back];
    bone.updateWorldMatrix(true, false);
    root.updateWorldMatrix(true, false);
    root.worldToLocal(at.setFromMatrixPosition(bone.matrixWorld));
    return [at.x, at.y + CARRIED_AT.up, at.z + CARRIED_AT.back];
  }

  /** `heightM` = height of the body in the units of its shape: the seams of a fox are as wide as those of a person. */
  private burnDown(materials: readonly Material[], heightM: number): void {
    for (const material of materials) {
      const { color } = material as { color?: Color };
      if (color instanceof Color) color.copy(CINDER);
    }
    patchEmberBody(materials, {
      ...this.ember,
      uEmberGrain: { value: PERSON_M / Math.max(heightM, 1e-3) },
    });
  }
}
