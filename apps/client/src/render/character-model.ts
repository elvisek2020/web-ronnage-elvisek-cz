/**
 * Procedural low-poly character (M4.4 §3.4, M4.3 §7.3): body cylinder, shoulders, icosahedron
 * head, nose cone and (M4.3) a hair cap. It is the look before M4.3, the fallback of every player
 * figure while its GLB model loads, on load errors and on the `low` preset – in the world and in
 * the lobby preview (one builder for both). M4.3 tints it with the appearance: body = class colour
 * × outfit tint, trim = body × 0.6, head = skin colour, hair cap = hair colour (hidden without
 * hair). Geometries are shared by every model (a few tiny buffers for the page lifetime); each
 * model owns its materials, so hit flash and fade stay per figure and `dispose()` frees them.
 * M4.8: `setSit` lowers the upper body onto a shortened torso: a wider one, the skirt of somebody who kneels, or one on
 * crossed legs, which the figure has only then.
 */
import {
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { safeColor } from '../util/color';

const BODY_HEIGHT = 1.25;
const HEAD_Y = BODY_HEIGHT + 0.3;
const HEAD_RADIUS = 0.27;
/** Skin colour of the figure before M4.3 (and without an appearance). */
export const PROCEDURAL_SKIN = '#e2c29f';
const TRIM_FACTOR = 0.6;
/**
 * M6.5: how much of the body takes the colour of the armour; the rest stays the colour of the class. With less the blue
 * armour of the orange warden turns purple.
 */
const ARMOUR_SHARE = 0.85;

/** Height of the top of the head above the feet (m); frames the preview camera. */
export const CHARACTER_MODEL_HEIGHT = HEAD_Y + HEAD_RADIUS;
/** M4.8: the seated torso widens by this share at full weight (the skirt of somebody who kneels). */
const SIT_WIDEN = 0.3;
/** … and gets this much narrower on crossed legs. */
const SIT_NARROW = 0.2;
/** M4.8: the procedural torso never gets shorter than this share of its height. */
const SIT_MIN_TORSO = 0.45;

/**
 * M4.8: how far the procedural figure's top goes down at a seated weight, for a GLB drop of
 * `dropM` on a figure `characterHeightM` tall (scaled to the procedural height, capped so the
 * torso keeps `SIT_MIN_TORSO` of its height). Pure, tested.
 */
export function proceduralSitDrop(weight: number, dropM: number, characterHeightM: number): number {
  const w = Number.isFinite(weight) ? Math.min(Math.max(weight, 0), 1) : 0;
  if (!(characterHeightM > 0) || !(dropM > 0)) return 0;
  const scaled = (dropM * CHARACTER_MODEL_HEIGHT) / characterHeightM;
  return Math.min(scaled, BODY_HEIGHT * (1 - SIT_MIN_TORSO)) * w;
}

/** Breathing bob: amplitude (m; the offset stays within 0 … 2 × amplitude ≤ 2 cm) and period (s). */
export const IDLE_BOB_AMPLITUDE_M = 0.008;
export const IDLE_BOB_PERIOD_S = 3.2;

/** M6.5: what the figure shows of the clothes, colours of `visuals.wardrobe` (`low`); null = nothing. */
export interface ProceduralArmour {
  /** Mixed into the body (`ARMOUR_SHARE`). */
  readonly cloth: string | null;
  /** Shoulders and nose instead of a darker shade of the body. */
  readonly trim: string | null;
  /** Something is on the head: the cap has its colour, also without hair. */
  readonly head: string | null;
}

/** Colours of the procedural figure (all `#rrggbb`). */
export interface ProceduralColors {
  readonly classColor: string;
  /** Multiplied into the class colour (`#ffffff` = the class colour unchanged). */
  readonly outfitTint: string;
  readonly skin: string;
  /** Hair cap colour; null hides the cap (no hair chosen, or no appearance at all). */
  readonly hair: string | null;
  /** M6.5: absent = clothes unknown, only the class colour. */
  readonly armour?: ProceduralArmour;
  /** HN: nobody is in the clothes. */
  readonly headless?: true;
}

export interface CharacterModel {
  /** Root to add to a scene; feet at y = 0, facing +Z. */
  readonly root: Group;
  /** Everything that bobs, lunges and falls (child of `root`). */
  readonly body: Group;
  /** The model's own materials (hit flash, corpse fade). */
  readonly materials: readonly MeshLambertMaterial[];
  /** Re-tints the model with a class colour only (skin and hair stay). */
  setColor(color: string): void;
  /** Re-tints the model with appearance colours. */
  setColors(colors: ProceduralColors): void;
  /** Idle animation step (breathing/bob), `timeS` = seconds since start. */
  animate(timeS: number): void;
  /**
   * M4.8: seated pose: the upper body goes down by `dropM` (from `proceduralSitDrop`) onto a
   * shortened torso that widens with `weight` (0 = standing), or keeps its width on `crossed` legs.
   */
  setSit(weight: number, dropM: number, crossed?: boolean): void;
  /** Frees the model's own materials and detaches it. Idempotent. */
  dispose(): void;
}

/** Crossed legs: hip, knee and foot of the left one, the right one mirrored (m). */
const CROSSED = [
  [0.12, 0.17, 0.02],
  [0.5, 0.14, 0.3],
  [-0.14, 0.09, 0.47],
] as const;

function crossedLegs(): BufferGeometry {
  const limbs = [1, -1].flatMap((side) => {
    const joints = CROSSED.map(([x, y, z]) => new Vector3(x * side, y, z + side * 0.03));
    return joints.slice(1).map((to, i) => {
      const along = to.clone().sub(joints[i]!);
      const limb = new CylinderGeometry(0.1, 0.13 - i * 0.02, along.length() + 0.12, 6);
      limb.applyQuaternion(
        new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), along.clone().normalize()),
      );
      const middle = joints[i]!.clone().addScaledVector(along, 0.5);
      return limb.translate(middle.x, middle.y, middle.z);
    });
  });
  return mergeGeometries(limbs);
}

// Shared by every procedural character (never disposed).
const geometries = {
  body: new CylinderGeometry(0.28, 0.42, BODY_HEIGHT, 7),
  shoulders: new CylinderGeometry(0.42, 0.34, 0.22, 7),
  head: new IcosahedronGeometry(HEAD_RADIUS, 0),
  nose: new ConeGeometry(0.09, 0.32, 5),
  hair: new SphereGeometry(HEAD_RADIUS + 0.035, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.55),
  legs: crossedLegs(),
};

/** Vertical offset of the idle bob at `timeS`: 0 at rest, at most 2 × amplitude. */
export function idleBobOffset(timeS: number): number {
  if (!Number.isFinite(timeS)) return 0;
  return IDLE_BOB_AMPLITUDE_M * (1 - Math.cos((2 * Math.PI * timeS) / IDLE_BOB_PERIOD_S));
}

function shadowed(mesh: Mesh, shadows: boolean): Mesh {
  mesh.castShadow = shadows;
  mesh.receiveShadow = shadows;
  return mesh;
}

/**
 * Builds the figure from a class colour (lobby before M4.3: no skin/hair choice) or from
 * appearance colours. `shadows` marks the meshes as shadow casters/receivers (world figures).
 */
export function buildCharacterModel(
  colors: string | ProceduralColors,
  shadows = false,
): CharacterModel {
  const bodyMaterial = new MeshLambertMaterial({ flatShading: true });
  const trimMaterial = new MeshLambertMaterial({ flatShading: true });
  const skinMaterial = new MeshLambertMaterial({ color: PROCEDURAL_SKIN, flatShading: true });
  const hairMaterial = new MeshLambertMaterial({ flatShading: true });
  const materials = [bodyMaterial, trimMaterial, skinMaterial, hairMaterial];

  const root = new Group();
  root.name = 'character-model';
  // Everything that bobs; the root stays on the ground.
  const body = new Group();

  const torso = shadowed(new Mesh(geometries.body, bodyMaterial), shadows);
  torso.position.y = BODY_HEIGHT / 2;
  const shoulders = shadowed(new Mesh(geometries.shoulders, trimMaterial), shadows);
  shoulders.position.y = BODY_HEIGHT - 0.05;
  const head = shadowed(new Mesh(geometries.head, skinMaterial), shadows);
  head.position.y = HEAD_Y;
  // The nose cone points along +Z (the facing): with rotation.y = heading it shows the facing.
  const nose = shadowed(new Mesh(geometries.nose, trimMaterial), shadows);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, HEAD_Y, 0.3);
  // Hair cap: the upper part of a slightly bigger sphere, tilted back a little.
  const hair = shadowed(new Mesh(geometries.hair, hairMaterial), shadows);
  hair.position.set(0, HEAD_Y + 0.02, -0.03);
  hair.rotation.x = -0.25;
  hair.visible = false;
  const legs = shadowed(new Mesh(geometries.legs, trimMaterial), shadows);
  legs.visible = false;
  body.add(torso, shoulders, head, nose, hair, legs);
  root.add(body);

  const setColor = (next: string): void => {
    const base = new Color(safeColor(next));
    bodyMaterial.color.copy(base);
    trimMaterial.color.copy(base).multiplyScalar(TRIM_FACTOR);
  };
  const setColors = (next: ProceduralColors): void => {
    const base = new Color(safeColor(next.classColor)).multiply(
      new Color(safeHex(next.outfitTint, '#ffffff')),
    );
    const { cloth = null, trim = null, head: cap = null } = next.armour ?? {};
    // The colour the player chose is that of the simple clothes, armour covers it.
    if (cloth !== null) base.copy(mixed(safeColor(next.classColor), cloth, ARMOUR_SHARE));
    bodyMaterial.color.copy(base);
    if (trim !== null) trimMaterial.color.set(trim);
    else trimMaterial.color.copy(base).multiplyScalar(TRIM_FACTOR);
    skinMaterial.color.set(safeHex(next.skin, PROCEDURAL_SKIN));
    const top = cap ?? next.hair;
    hair.visible = top !== null;
    if (top !== null) hairMaterial.color.set(safeHex(top, '#4b3526'));
    if (next.headless) for (const part of [head, nose, hair]) part.visible = false;
  };
  if (typeof colors === 'string') setColor(colors);
  else setColors(colors);

  let disposed = false;
  return {
    root,
    body,
    materials,
    setColor,
    setColors,
    animate(timeS) {
      body.position.y = idleBobOffset(timeS);
    },
    setSit(weight, dropM, crossed = false) {
      const w = Number.isFinite(weight) ? Math.min(Math.max(weight, 0), 1) : 0;
      const drop = Number.isFinite(dropM) ? Math.min(Math.max(dropM, 0), BODY_HEIGHT) : 0;
      const torsoHeight = BODY_HEIGHT - drop;
      const width = 1 + (crossed ? -SIT_NARROW : SIT_WIDEN) * w;
      torso.scale.set(width, torsoHeight / BODY_HEIGHT, width);
      legs.visible = crossed && w > 0;
      if (legs.visible) legs.scale.setScalar(w);
      torso.position.y = torsoHeight / 2;
      shoulders.position.y = BODY_HEIGHT - 0.05 - drop;
      head.position.y = HEAD_Y - drop;
      nose.position.y = HEAD_Y - drop;
      hair.position.y = HEAD_Y + 0.02 - drop;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const material of materials) material.dispose();
    },
  };
}

/** Mixes as a painter sees it (sRGB): in light the orange of the warden would win over every blue. */
function mixed(from: string, to: string, share: number): Color {
  const [a, b] = [from, to].map((hex) =>
    new Color(hex).getRGB({ r: 0, g: 0, b: 0 }, SRGBColorSpace),
  );
  const mix = (x = 0, y = 0) => x + (y - x) * share;
  return new Color().setRGB(mix(a?.r, b?.r), mix(a?.g, b?.g), mix(a?.b, b?.b), SRGBColorSpace);
}

function safeHex(value: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
