/**
 * HN „Nikdo“ (docs/milestones/HN-PV1.md §11, castle §8): what makes an ordinary dressed figure (`person-mob-figure.ts`) an empty suit of armour: no head and no hair, a
 * great helm of its own that comes off in the last phase and stays where it fell, and under it nothing but the dark inside of the collar. Light shines out of its seams while
 * every blow counts (`skin-state.ts`). Own code, no file.
 */
import type { ClipRef } from '@ronnage/content-schema';
import {
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  Vector3,
} from 'three';
import { isCalm } from './wardrobe/breath';
import { PropSink, type Point } from '../town/prop-sink';
import { CHARACTER_MODEL_HEIGHT } from '../character-model';
import { HALBERD_M, halberdShape } from '../trials/things';
import type { CharacterLook } from './appearance-render';
import type { EmberUniforms } from './ember-body';
import { plain, roofMaterial } from './roofs';
import { seamLight, skinOf } from './skin-state';

const HEAD_BONE = 'Head';
const HAND_BONE = 'hand_r';
/** Without a helm he now and then feels for his head: the act, and how long he forgets about it (ms). */
export const FEELS_ACT = 'feels';
const FEELS = { firstMs: 3_500, everyMs: 11_000 } as const;
/**
 * His halberd is one of those of „Zbraň ven!“: so long (m at scale 1), held so far from its end, and how it lies in the hand (as the staffs in content/visuals/characters.yaml). On the figure without bones it stands beside him.
 */
const HALBERD = {
  longM: 2.35,
  grip: 0.4,
  at: [-0.025, 0.085, 0.01],
  turnDeg: [-29, 0, -170],
  low: [-0.56, 0.02, 0.1],
} as const;
/** Of the figure without bones (`low`): its neck (m). */
const LOW = { y: 1.36, scale: 1.25 } as const;
/** The helm from the bone of the head (m). */
const WORN: Point = [0, 0.015, 0.012];
/** The way down: it hops off, falls and rolls a little (m/s, s). */
const FALL = { up: 1.5, aside: 1.15, ahead: 0.5, gravity: 7, rollS: 0.9 } as const;
/** It lies on its side (m over the ground at scale 1). */
const LIES_M = 0.13;

const TIN = 0x7d878f;
const DARK = 0x4b5258;
const BRASS = 0xb98d3e;
const PLUME = 0x9c2f2a;

/** Light behind the slits and in the seams: that of the stones, never of a fire. */
const LIGHT = new Color('#7ff3e2');

/** A great helm, its chin at y = -0.13: a barrel, a cross of brass with two slits, a crest one sees from above. */
function helm(sink: PropSink): void {
  const part = { noAo: true };
  const round = { ...part, segments: 12 };
  sink.lathe(
    [
      [0.142, -0.14],
      [0.152, -0.13],
      [0.146, 0.02],
      [0.15, 0.09],
      [0.135, 0.19],
      [0.085, 0.235],
      [0.001, 0.25],
    ],
    [0, 0, 0],
    TIN,
    round,
  );
  // Its inside, seen when it lies there.
  sink.cyl(0.138, 0.138, 0.004, [0, -0.128, 0], 0x14181b, round);
  sink.cyl(0.158, 0.158, 0.026, [0, 0.062, 0], BRASS, { ...round, open: true });
  sink.box(0.026, 0.3, 0.02, [0, 0.01, 0.146], BRASS, part);
  // The slits: turquoise, at every hour.
  for (const side of [-1, 1]) {
    sink.box(0.072, 0.021, 0.012, [side * 0.055, 0.062, 0.151], 0x0b1012, part);
    sink.box(0.058, 0.01, 0.012, [side * 0.055, 0.062, 0.156], 0x86f5e6, { ...part, glow: 1.5 });
    for (const row of [0, 1, 2])
      sink.box(0.012, 0.012, 0.01, [side * 0.06, -0.02 - row * 0.03, 0.146], DARK, part);
  }
  for (let i = 0; i < 7; i += 1) {
    const at = (i / 6 - 0.5) * 2;
    const y = 0.25 + 0.055 * (1 - at * at);
    sink.box(0.034, 0.1, 0.062, [0, y, -0.02 - at * 0.13], PLUME, {
      ...part,
      rot: [at * 0.7, 0, 0],
    });
  }
}

let helmShape: BufferGeometry | null = null;
function helmGeometry(): BufferGeometry {
  if (!helmShape) {
    const sink = new PropSink();
    sink.place(0, 0, 0, 0, 0.35);
    helm(sink);
    helmShape = plain(sink.build()!);
  }
  return helmShape;
}
let collarShape: BufferGeometry | null = null;
let halberd: BufferGeometry | null = null;

export class TinSuit {
  private readonly helm = new Mesh(helmGeometry(), roofMaterial());
  /** Closes the collar from above: one looks into the dark, not through him. */
  private readonly inside = new MeshBasicMaterial({ color: '#0a0f11', fog: true });
  private readonly collar: Mesh;
  private readonly weapon = new Group();
  private light = 0;
  private feelsAtMs: number | null = null;
  /** Where it fell from and to which side, in the world. */
  private fell: { readonly from: Vector3; readonly heading: number; readonly atMs: number } | null =
    null;
  private carrier: Object3D | null = null;
  private readonly calm = isCalm();

  constructor(
    private readonly id: number | undefined,
    /** Stands and faces like the figure, at scale 1 of the world. */
    private readonly ground: Group,
  ) {
    collarShape ??= new CylinderGeometry(0.105, 0.09, 0.05, 12);
    this.collar = new Mesh(collarShape, this.inside);
    this.collar.name = 'tin:collar';
    this.helm.name = 'tin:helm';
    this.helm.castShadow = true;
    halberd ??= halberdShape();
    const pole = new Mesh(halberd, roofMaterial());
    pole.name = 'tin:halberd';
    pole.castShadow = true;
    pole.scale.setScalar(HALBERD.longM / HALBERD_M);
    pole.position.y = -HALBERD.grip * HALBERD.longM;
    this.weapon.add(pole);
  }

  /** Nobody is in it, and the helm of the set gives way to its own. */
  static dress(look: CharacterLook, feels?: ClipRef): CharacterLook {
    if (!look.worn) return { ...look, hasHair: false };
    const { worn } = look;
    return {
      ...look,
      ...{ headless: true, hasHair: false, parts: [], gear: [] },
      // Not the stance of a warden behind his shield: he stands as the guards do, or his spear would point at the ground.
      classId: '',
      acts: { ...look.acts, ...(feels ? { [FEELS_ACT]: feels } : {}) },
      worn: {
        ...worn,
        ...{ hair: [], beard: [], breath: null },
        pieces: worn.pieces.filter(({ slot }) => slot !== 'head'),
        low: { ...worn.low, head: null },
      },
    };
  }

  /** Is this the moment to feel for it? `idle` = he has nothing else to do. */
  feels(idle: boolean, nowMs: number): boolean {
    if (!skinOf(this.id ?? 0).bare || !idle) return false;
    this.feelsAtMs ??= nowMs + FEELS.firstMs;
    if (nowMs < this.feelsAtMs) return false;
    this.feelsAtMs = nowMs + FEELS.everyMs;
    return true;
  }

  /** Every frame, before the body is drawn: light in the seams, or none. */
  shine(ember: EmberUniforms, dtS: number, nowMs: number): void {
    this.light = seamLight(this.light, skinOf(this.id ?? 0), nowMs, dtS, this.calm);
    ember.uEmberHeat.value = this.light;
    ember.uEmberVein.value.copy(LIGHT).multiplyScalar(this.light * 1.35);
    ember.uEmberHem.value.copy(LIGHT);
    this.inside.color.set('#0a0f11').lerp(LIGHT, this.light * 0.75);
  }

  /** After the bones have moved. `carrierOf` = the bone, or the whole body when it has none. */
  update(
    carrierOf: (bone: string) => Object3D,
    hasBones: boolean,
    shown: boolean,
    scale: number,
    nowMs: number,
    /** Of the figure now (m): without bones it is lower on its knees, and so is everything on its neck. */
    heightM = CHARACTER_MODEL_HEIGHT,
  ): void {
    const carrier = carrierOf(HEAD_BONE);
    const sinks = hasBones ? 0 : heightM - CHARACTER_MODEL_HEIGHT;
    const { bare } = skinOf(this.id ?? 0);
    if (this.carrier !== carrier) {
      this.carrier = carrier;
      const size = hasBones ? 1 : LOW.scale;
      this.collar.position.set(0, hasBones ? -0.045 : LOW.y - 0.14, 0);
      this.collar.scale.set(size, 1, size);
      carrier.add(this.collar);
      this.hold(carrierOf(HAND_BONE), hasBones);
      if (!bare) this.wear(carrier, hasBones);
    }
    this.collar.visible = shown;
    if (!hasBones) this.collar.position.y = LOW.y - 0.14 + sinks;
    this.weapon.visible = shown;
    if (!bare) {
      if (this.helm.parent !== carrier) this.wear(carrier, hasBones);
      if (!hasBones) this.helm.position.y = LOW.y + 0.06 + sinks;
      this.helm.visible = shown;
      this.fell = null;
      return;
    }
    // Whoever comes back finds him bare: where it fell nobody knows any more.
    this.helm.visible = shown && bare.sinceMs !== null;
    if (bare.sinceMs === null) return;
    if (!this.fell) {
      this.helm.updateWorldMatrix(true, false);
      const from = new Vector3().setFromMatrixPosition(this.helm.matrixWorld);
      this.fell = { from, heading: this.ground.parent?.rotation.y ?? 0, atMs: bare.sinceMs };
      this.ground.add(this.helm);
    }
    this.fall(this.fell, scale, nowMs);
  }

  dispose(): void {
    this.helm.removeFromParent();
    this.collar.removeFromParent();
    this.weapon.removeFromParent();
    this.inside.dispose();
  }

  private hold(hand: Object3D, hasBones: boolean): void {
    const [x, y, z] = HALBERD.turnDeg.map(MathUtils.degToRad) as [number, number, number];
    if (hasBones) this.weapon.rotation.set(x, y, z);
    else this.weapon.rotation.set(0, 0, 0);
    const place: Point = hasBones ? HALBERD.at : HALBERD.low;
    this.weapon.position.set(place[0], place[1], place[2]);
    if (!hasBones) this.weapon.position.y += HALBERD.grip * HALBERD.longM;
    hand.add(this.weapon);
  }

  private wear(carrier: Object3D, hasBones: boolean): void {
    this.helm.scale.setScalar(hasBones ? 1 : LOW.scale);
    this.helm.rotation.set(0, 0, 0);
    if (hasBones) this.helm.position.set(...WORN);
    else this.helm.position.set(0, LOW.y + 0.06, 0);
    carrier.add(this.helm);
  }

  /** It belongs to the place where it fell, wherever he walks. */
  private fall(
    { atMs, from, heading }: NonNullable<TinSuit['fell']>,
    scale: number,
    nowMs: number,
  ): void {
    const { ground, helm } = this;
    const root = ground.parent;
    if (!root) return;
    const s = Math.max((nowMs - atMs) / 1000, 0);
    const lies = root.position.y + LIES_M * scale;
    const drop = Math.max(from.y - lies, 0.01);
    const gravity = FALL.gravity * scale;
    const up = FALL.up * Math.sqrt(scale);
    const landS = (up + Math.sqrt(up * up + 2 * gravity * drop)) / gravity;
    const t = Math.min(s, landS);
    const rolls = Math.min(Math.max(s - landS, 0) / FALL.rollS, 1);
    const way = (t + 0.35 * rolls * (2 - rolls)) * scale;
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    // To his left and a little ahead.
    const [aside, ahead] = [FALL.aside * way, FALL.ahead * way];
    const at = new Vector3(
      from.x + cos * aside + sin * ahead,
      Math.max(from.y + up * t - (gravity * t * t) / 2, lies),
      from.z - sin * aside + cos * ahead,
    );
    ground.updateWorldMatrix(true, false);
    helm.position.copy(ground.worldToLocal(at));
    helm.scale.setScalar(scale);
    // One and a quarter turns in the air, so it ends on its side, and there it rocks to a stop.
    const turn = (t / landS) * (Math.PI / 2 + Math.PI * 2);
    const rocks = Math.sin(rolls * 9) * (1 - rolls) * 0.35;
    helm.rotation.set(0, heading - root.rotation.y + 0.7 * rolls, -turn + rocks);
  }
}
