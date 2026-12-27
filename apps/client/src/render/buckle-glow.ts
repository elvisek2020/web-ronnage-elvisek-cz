/**
 * V3 (docs/modules/client-buckles.md): a buckle of step III glows like a small ember on whoever wears it, stronger at night. Seven fixed spots of the body, one
 * for every place, hang on its bones. The embers of everybody in sight are one draw call of `Halos`, no light of three, and nobody's figure is drawn with one
 * more call. On `low` they are points without a glow.
 */
import type { EquipSlotName } from '@ronnage/protocol';
import { decodeBuckles, EQUIP_SLOTS } from '@ronnage/protocol';
import { type Object3D, type Scene, Vector3 } from 'three';
import { nightLightLevel } from './atmosphere/night-lights';
import { CHARACTER_MODEL_HEIGHT } from './character-model';
import type { CharacterFigure } from './figures/character-figure';
import { isCalm } from './figures/wardrobe/breath';
import { Halos, type Halo } from './halos';

/** From this step on it glows. */
export const GLOWS_FROM = 3;
const COLOR = '#ff8f2e';
/** By day an ember is only just seen, seven of them at night. */
const DAY = 0.5;
const SIZE_M = { model: 0.13, low: 0.1 } as const;
/** Above this the procedural figure has its shoulders and its head (m). */
const LOW_CHEST_M = 1.1;
/** Never smaller on the screen (px, across, with the soft edge). */
const MIN_PX = 7;
const FADE_M = [38, 60] as const;
/** People in sight times seven; whoever is behind that has none. */
const MOST = 60 * EQUIP_SLOTS.length;

interface Spot {
  /** Joint of the shared skeleton and the place on it (m, in its own axes): just outside of the thickest clothes there. */
  readonly bone: string;
  readonly at: readonly [number, number, number];
  /** The same on the procedural figure (m from its feet, facing +Z). */
  readonly low: readonly [number, number, number];
  /** So much nearer to the eye (m): a thicker piece than expected does not hide it, the body behind it does. */
  readonly pullM: number;
}

/**
 * The seven places. The weapon and the shield have theirs on the shoulders, where their straps meet, the others lie on the sides: one mostly sees a character
 * from behind and from above. Measured on the shipped bodies and clothes (`buckle-glow.test.ts`).
 */
export const BUCKLE_SPOTS: Readonly<Record<EquipSlotName, Spot>> = {
  right_hand: {
    ...{ bone: 'upperarm_r', at: [0.08, -0.11, -0.018], low: [-0.43, 1.21, 0], pullM: 0.1 },
  },
  left_hand: {
    ...{ bone: 'upperarm_l', at: [-0.09, -0.08, -0.035], low: [0.43, 1.21, 0], pullM: 0.1 },
  },
  head: { bone: 'Head', at: [0.125, 0.077, -0.004], low: [0.3, 1.52, 0.05], pullM: 0.06 },
  chest: { bone: 'spine_03', at: [0.045, 0.06, 0.19], low: [0, 0.92, 0.42], pullM: 0.1 },
  legs: { bone: 'pelvis', at: [-0.175, 0.04, 0.07], low: [-0.41, 0.62, 0.08], pullM: 0.12 },
  hands: { bone: 'hand_r', at: [0.055, -0.01, 0.025], low: [-0.46, 0.34, 0.06], pullM: 0.08 },
  // A long robe hangs over the boot.
  feet: { bone: 'foot_l', at: [0.06, -0.02, -0.046], low: [0.46, 0.1, 0.12], pullM: 0.3 },
};

const point = new Vector3();

/** The glowing buckles of one figure. */
export class GlowingBuckles {
  private body: Object3D | null = null;
  private carriers: readonly Object3D[] = [];
  /** Not everybody's embers breathe in step. */
  private readonly phase = Math.random() * 7;

  private constructor(
    private readonly spots: readonly Spot[],
    private readonly figure: Pick<
      CharacterFigure,
      'bodyNow' | 'carrierOf' | 'height' | 'modelShown'
    >,
  ) {}

  /** Null = none of them glows. */
  static of(
    buckles: string | undefined,
    figure: Pick<CharacterFigure, 'bodyNow' | 'carrierOf' | 'height' | 'modelShown'>,
  ): GlowingBuckles | null {
    if (buckles === undefined) return null;
    const steps = decodeBuckles(buckles);
    const spots = EQUIP_SLOTS.filter((slot) => (steps[slot] ?? 0) >= GLOWS_FROM).map(
      (slot) => BUCKLE_SPOTS[slot],
    );
    return spots.length > 0 ? new GlowingBuckles(spots, figure) : null;
  }

  collect(out: Halo[], strength: number, nowMs: number | null): void {
    const { figure, spots } = this;
    if (this.body !== figure.bodyNow) {
      this.body = figure.bodyNow;
      this.carriers = spots.map(({ bone }) => figure.carrierOf(bone));
    }
    const { modelShown } = figure;
    // The procedural figure sits down by growing shorter: the head and the shoulders sink, the rest is pressed together.
    const sunkM = modelShown ? 0 : CHARACTER_MODEL_HEIGHT - figure.height;
    spots.forEach(({ at, low, pullM }, i) => {
      const carrier = this.carriers[i]!;
      // This frame has moved the bones, their matrices come only with the picture.
      carrier.updateWorldMatrix(true, false);
      const [x, y, z] = modelShown ? at : low;
      const down = y > LOW_CHEST_M ? sunkM : (sunkM * y) / LOW_CHEST_M;
      point.set(x, y - down, z).applyMatrix4(carrier.matrixWorld);
      const breath =
        nowMs === null ? 1 : 0.86 + 0.14 * Math.sin(nowMs / 640 + this.phase + i * 1.9);
      out.push({
        ...{ x: point.x, y: point.y, z: point.z, color: COLOR, pullM },
        sizeM: modelShown ? SIZE_M.model : SIZE_M.low,
        strength: strength * breath,
      });
    });
  }
}

export class BuckleGlow {
  private readonly halos: Halos;
  private readonly calm = isCalm();

  constructor(scene: Scene, models: boolean) {
    this.halos = new Halos(MOST, MIN_PX, { fadeM: FADE_M });
    this.halos.mesh.name = 'buckles';
    this.setModels(models);
    scene.add(this.halos.mesh);
  }

  /** `RenderQuality.models`: without them the embers are bare points. */
  setModels(models: boolean): void {
    this.halos.setSoft(models ? 0.55 : 0);
  }

  draw(wearers: readonly GlowingBuckles[], nowMs: number): void {
    const strength = DAY + (1 - DAY) * nightLightLevel();
    const lit: Halo[] = [];
    for (const wearer of wearers) wearer.collect(lit, strength, this.calm ? null : nowMs);
    this.halos.set(lit);
  }

  dispose(): void {
    this.halos.dispose();
  }
}
