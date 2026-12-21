/**
 * Procedural low-poly creatures for mobs (M3): only boxes, cones, cylinders and spheres, tinted by
 * the content colour (M4.3: washed towards the watercolour palette, `paletteColor`). They draw
 * every mob without a GLB model and are the fallback of the GLB ones (M4.3 §7.5). Geometries are shared per model; every creature gets its own two materials
 * (body + darker trim) so it can flash and fade on its own. Placeholder art (no assets).
 *
 * A creature faces +Z (heading 0, like player figures) and stands on y = 0 at scale 1. Legs hang
 * from pivots so the walk animation only rotates the pivots.
 */
import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshLambertMaterial,
  SphereGeometry,
  type BufferGeometry,
} from 'three';

/** Procedural models known to the client (content `appearance.model`, `MOB_MODELS`). */
export type CreatureModel = 'wolf' | 'boar' | 'spider' | 'beetle' | 'critter';

/** How a leg swings while walking. */
export interface LegRig {
  pivot: Group;
  /** Phase offset (radians) of this leg in the gait. */
  phase: number;
  /** Swing axis: `x` = forward/back (quadrupeds), `y` = sideways sweep (spiders, beetles). */
  axis: 'x' | 'y';
  /** Resting rotation around the axis. */
  rest: number;
}

export interface Creature {
  /** Everything that bobs, lunges and falls (child of the figure root). */
  body: Group;
  legs: LegRig[];
  /** Own materials (body, trim) for hit flash and fade. */
  materials: MeshLambertMaterial[];
  /** Height of the creature's top at scale 1 (nameplate, picking). */
  height: number;
  /** Rough horizontal radius at scale 1 (picking, selection ring). */
  radius: number;
}

const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);

// Shared geometries (never disposed: a few tiny buffers for the page lifetime).
const geometry = {
  wolf: {
    body: box(0.42, 0.42, 1.05),
    head: box(0.34, 0.32, 0.38),
    snout: box(0.18, 0.15, 0.26),
    ear: new ConeGeometry(0.06, 0.16, 4),
    leg: box(0.11, 0.48, 0.11),
    tail: box(0.09, 0.09, 0.45),
  },
  boar: {
    body: box(0.62, 0.6, 1.0),
    head: box(0.44, 0.42, 0.42),
    snout: new CylinderGeometry(0.12, 0.14, 0.18, 6),
    tusk: new ConeGeometry(0.035, 0.2, 4),
    leg: box(0.15, 0.34, 0.15),
    bristle: box(0.12, 0.12, 0.8),
  },
  spider: {
    abdomen: new IcosahedronGeometry(0.42, 1),
    head: new IcosahedronGeometry(0.22, 0),
    upper: box(0.06, 0.06, 0.5),
    lower: box(0.05, 0.05, 0.55),
    eye: new SphereGeometry(0.04, 6, 4),
  },
  beetle: {
    shell: new SphereGeometry(0.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
    head: box(0.32, 0.22, 0.24),
    horn: new ConeGeometry(0.05, 0.28, 4),
    leg: box(0.05, 0.05, 0.42),
  },
  // M4.2: small long-eared field animal (beginner mob), about 0.45 m tall to the ear tips.
  critter: {
    body: box(0.26, 0.2, 0.38),
    haunch: box(0.28, 0.16, 0.16),
    head: box(0.18, 0.16, 0.18),
    nose: box(0.06, 0.05, 0.04),
    ear: box(0.05, 0.15, 0.025),
    leg: box(0.06, 0.08, 0.06),
    tail: new IcosahedronGeometry(0.06, 0),
  },
} satisfies Record<CreatureModel, Record<string, BufferGeometry>>;

const KNOWN_MODELS: ReadonlySet<string> = new Set(Object.keys(geometry));

/** Model id from the state, falling back to the wolf for an unknown one (never crashes). */
export function creatureModelOf(model: string): CreatureModel {
  return KNOWN_MODELS.has(model) ? (model as CreatureModel) : 'wolf';
}

function mesh(geo: BufferGeometry, material: MeshLambertMaterial): Mesh {
  const m = new Mesh(geo, material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Adds a leg pivot at `(x, y, z)` holding `parts` and returns its rig. */
function leg(
  body: Group,
  x: number,
  y: number,
  z: number,
  parts: Mesh[],
  rig: Omit<LegRig, 'pivot'>,
): LegRig {
  const pivot = new Group();
  pivot.position.set(x, y, z);
  pivot.add(...parts);
  body.add(pivot);
  if (rig.axis === 'x') pivot.rotation.x = rig.rest;
  else pivot.rotation.y = rig.rest;
  return { pivot, ...rig };
}

function quadrupedLegs(
  body: Group,
  geo: BufferGeometry,
  material: MeshLambertMaterial,
  legLength: number,
  halfWidth: number,
  halfLength: number,
): LegRig[] {
  const legs: LegRig[] = [];
  // Diagonal pairs move together (trot): front-left with back-right.
  const corners: Array<[number, number, number]> = [
    [-halfWidth, halfLength, 0],
    [halfWidth, halfLength, Math.PI],
    [-halfWidth, -halfLength, Math.PI],
    [halfWidth, -halfLength, 0],
  ];
  for (const [x, z, phase] of corners) {
    const part = mesh(geo, material);
    part.position.y = -legLength / 2;
    legs.push(leg(body, x, legLength, z, [part], { phase, axis: 'x', rest: 0 }));
  }
  return legs;
}

function buildWolf(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.wolf;
  const torso = mesh(g.body, main);
  torso.position.set(0, 0.68, 0);
  const head = mesh(g.head, main);
  head.position.set(0, 0.9, 0.62);
  const snout = mesh(g.snout, trim);
  snout.position.set(0, 0.84, 0.9);
  const earL = mesh(g.ear, trim);
  earL.position.set(-0.1, 1.12, 0.58);
  const earR = mesh(g.ear, trim);
  earR.position.set(0.1, 1.12, 0.58);
  const tail = mesh(g.tail, trim);
  tail.position.set(0, 0.78, -0.7);
  tail.rotation.x = 0.6;
  body.add(torso, head, snout, earL, earR, tail);
  return quadrupedLegs(body, g.leg, trim, 0.48, 0.14, 0.38);
}

function buildBoar(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.boar;
  const torso = mesh(g.body, main);
  torso.position.set(0, 0.62, 0);
  const bristle = mesh(g.bristle, trim);
  bristle.position.set(0, 0.96, -0.02);
  const head = mesh(g.head, main);
  head.position.set(0, 0.6, 0.66);
  const snout = mesh(g.snout, trim);
  snout.rotation.x = Math.PI / 2;
  snout.position.set(0, 0.54, 0.92);
  const tuskL = mesh(g.tusk, trim);
  tuskL.position.set(-0.14, 0.5, 0.92);
  tuskL.rotation.x = -0.5;
  const tuskR = mesh(g.tusk, trim);
  tuskR.position.set(0.14, 0.5, 0.92);
  tuskR.rotation.x = -0.5;
  body.add(torso, bristle, head, snout, tuskL, tuskR);
  return quadrupedLegs(body, g.leg, trim, 0.34, 0.2, 0.32);
}

function buildSpider(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.spider;
  const abdomen = mesh(g.abdomen, main);
  abdomen.position.set(0, 0.62, -0.38);
  abdomen.scale.set(1, 0.85, 1.15);
  const head = mesh(g.head, trim);
  head.position.set(0, 0.5, 0.14);
  const eyeL = mesh(g.eye, trim);
  eyeL.position.set(-0.08, 0.58, 0.33);
  const eyeR = mesh(g.eye, trim);
  eyeR.position.set(0.08, 0.58, 0.33);
  body.add(abdomen, head, eyeL, eyeR);

  const legs: LegRig[] = [];
  for (let i = 0; i < 4; i++) {
    for (const side of [-1, 1]) {
      // Upper segment goes out and up, lower segment down to the ground.
      const upper = mesh(g.upper, trim);
      upper.rotation.set(-0.5, 0, 0);
      upper.position.set(0, 0.12, 0.22);
      const lower = mesh(g.lower, trim);
      lower.rotation.set(1.0, 0, 0);
      lower.position.set(0, 0.03, 0.62);
      const sweep = side * (Math.PI / 2) + side * (i - 1.5) * -0.42;
      legs.push(
        leg(body, side * 0.12, 0.45, 0.2 - i * 0.1, [upper, lower], {
          phase: (i % 2 === 0 ? 0 : Math.PI) + (side > 0 ? Math.PI : 0),
          axis: 'y',
          rest: sweep,
        }),
      );
    }
  }
  return legs;
}

function buildBeetle(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.beetle;
  const shell = mesh(g.shell, main);
  shell.scale.set(1, 0.7, 1.3);
  shell.position.set(0, 0.22, -0.05);
  const head = mesh(g.head, trim);
  head.position.set(0, 0.28, 0.66);
  const horn = mesh(g.horn, trim);
  horn.rotation.x = 1.1;
  horn.position.set(0, 0.4, 0.84);
  body.add(shell, head, horn);

  const legs: LegRig[] = [];
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) {
      const part = mesh(g.leg, trim);
      part.rotation.x = 0.35;
      part.position.set(0, -0.06, 0.2);
      const sweep = side * (Math.PI / 2) + side * (i - 1) * -0.5;
      legs.push(
        leg(body, side * 0.3, 0.22, 0.32 - i * 0.32, [part], {
          phase: (i % 2 === 0 ? 0 : Math.PI) + (side > 0 ? Math.PI : 0),
          axis: 'y',
          rest: sweep,
        }),
      );
    }
  }
  return legs;
}

function buildCritter(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.critter;
  const torso = mesh(g.body, main);
  torso.position.set(0, 0.18, 0);
  const haunch = mesh(g.haunch, main);
  haunch.position.set(0, 0.17, -0.14);
  const head = mesh(g.head, main);
  head.position.set(0, 0.28, 0.22);
  const nose = mesh(g.nose, trim);
  nose.position.set(0, 0.27, 0.32);
  // Two tall ears, slightly spread and tilted back.
  const earL = mesh(g.ear, trim);
  earL.position.set(-0.045, 0.42, 0.2);
  earL.rotation.set(-0.25, 0, 0.12);
  const earR = mesh(g.ear, trim);
  earR.position.set(0.045, 0.42, 0.2);
  earR.rotation.set(-0.25, 0, -0.12);
  const tail = mesh(g.tail, trim);
  tail.position.set(0, 0.22, -0.24);
  body.add(torso, haunch, head, nose, earL, earR, tail);
  return quadrupedLegs(body, g.leg, trim, 0.08, 0.09, 0.13);
}

const BUILDERS: Record<
  CreatureModel,
  {
    build: (body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial) => LegRig[];
    height: number;
    radius: number;
  }
> = {
  wolf: { build: buildWolf, height: 1.2, radius: 0.6 },
  boar: { build: buildBoar, height: 1.05, radius: 0.65 },
  spider: { build: buildSpider, height: 0.95, radius: 0.85 },
  beetle: { build: buildBeetle, height: 0.6, radius: 0.7 },
  critter: { build: buildCritter, height: 0.5, radius: 0.32 },
};

/** Watercolour paper tone the M4.3 palette leans towards (matches the painted terrain). */
const PALETTE_PAPER = new Color('#efe4cc');
/** Share of the paper tone mixed into a creature colour, and the saturation kept. */
const PALETTE_MIX = 0.14;
const PALETTE_SATURATION = 0.85;
/** Trim (legs, snout, ears): darker and slightly warmer than the body. */
const TRIM_FACTOR = 0.58;
const TRIM_WARMTH = new Color('#5a4632');
const TRIM_WARMTH_MIX = 0.12;

/**
 * M4.3 restyle of the procedural creatures: the content colour, slightly desaturated and washed
 * towards the paper tone of the watercolour terrain (`#rrggbb` in, Color out; pure).
 */
export function paletteColor(color: string): Color {
  const base = new Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  base.setHSL(hsl.h, hsl.s * PALETTE_SATURATION, hsl.l);
  return base.lerp(PALETTE_PAPER, PALETTE_MIX);
}

/** Trim colour belonging to a palette body colour. */
export function paletteTrim(body: Color): Color {
  return body.clone().multiplyScalar(TRIM_FACTOR).lerp(TRIM_WARMTH, TRIM_WARMTH_MIX);
}

/** Builds a creature of `model` tinted with `color` (`#rrggbb`) at scale 1. */
export function buildCreature(model: CreatureModel, color: string): Creature {
  const base = paletteColor(color);
  const main = new MeshLambertMaterial({ color: base, flatShading: true });
  const trim = new MeshLambertMaterial({ color: paletteTrim(base), flatShading: true });
  const body = new Group();
  const spec = BUILDERS[model];
  const legs = spec.build(body, main, trim);
  return { body, legs, materials: [main, trim], height: spec.height, radius: spec.radius };
}

/** Maximum leg swing (radians) at full walk. */
export const LEG_SWING_RAD = 0.55;

/** Poses the legs for a gait phase; `amount` 0 = standing, 1 = full walk. */
export function poseLegs(legs: readonly LegRig[], phase: number, amount: number): void {
  for (const rig of legs) {
    const swing = Math.sin(phase + rig.phase) * LEG_SWING_RAD * amount;
    if (rig.axis === 'x') rig.pivot.rotation.x = rig.rest + swing;
    else rig.pivot.rotation.y = rig.rest + swing * 0.6;
  }
}
