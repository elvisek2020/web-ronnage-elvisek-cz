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
export type CreatureModel =
  | 'wolf'
  | 'boar'
  | 'spider'
  | 'beetle'
  | 'critter'
  // M6.2 (docs/milestones/M6.2.md §9, §10.6): stand-ins until the `region` GLB creatures load.
  | 'snake'
  | 'frog'
  | 'wasp'
  | 'stag'
  | 'deer'
  | 'fox'
  | 'bull'
  // M6.5: the donkey of the carter on `low`.
  | 'donkey'
  // R2.2: a person while its clothes load.
  | 'person';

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
  // --- M6.2 stand-ins ---
  snake: {
    segment: new SphereGeometry(0.11, 8, 6),
    head: box(0.2, 0.12, 0.26),
    tongue: box(0.02, 0.01, 0.12),
    eye: new SphereGeometry(0.025, 5, 4),
  },
  frog: {
    body: new SphereGeometry(0.26, 10, 8),
    head: box(0.32, 0.14, 0.2),
    eye: new SphereGeometry(0.07, 7, 5),
    thigh: box(0.12, 0.1, 0.24),
    foot: box(0.12, 0.04, 0.16),
    arm: box(0.06, 0.16, 0.06),
  },
  wasp: {
    thorax: new SphereGeometry(0.16, 8, 6),
    abdomen: new ConeGeometry(0.17, 0.5, 8),
    band: new CylinderGeometry(0.155, 0.155, 0.05, 8),
    head: new SphereGeometry(0.11, 8, 6),
    wing: box(0.36, 0.01, 0.16),
    leg: box(0.025, 0.025, 0.28),
    sting: new ConeGeometry(0.03, 0.12, 5),
  },
  deer: {
    body: box(0.34, 0.36, 0.86),
    neck: box(0.16, 0.42, 0.16),
    head: box(0.18, 0.18, 0.32),
    ear: box(0.04, 0.12, 0.08),
    leg: box(0.07, 0.62, 0.07),
    tail: box(0.08, 0.1, 0.06),
    tine: new CylinderGeometry(0.018, 0.03, 0.5, 5),
  },
  fox: {
    body: box(0.26, 0.26, 0.7),
    head: box(0.22, 0.2, 0.24),
    snout: box(0.1, 0.09, 0.2),
    ear: new ConeGeometry(0.05, 0.14, 4),
    leg: box(0.07, 0.3, 0.07),
    tail: new ConeGeometry(0.11, 0.55, 6),
    tip: new SphereGeometry(0.07, 6, 4),
  },
  bull: {
    body: box(0.8, 0.78, 1.5),
    hump: box(0.7, 0.3, 0.6),
    head: box(0.48, 0.46, 0.5),
    muzzle: box(0.36, 0.24, 0.16),
    horn: new ConeGeometry(0.05, 0.42, 5),
    leg: box(0.18, 0.62, 0.18),
    tail: box(0.06, 0.5, 0.06),
  },
  person: {
    torso: box(0.46, 0.62, 0.28),
    head: box(0.24, 0.28, 0.25),
    scarf: box(0.3, 0.16, 0.31),
    arm: box(0.12, 0.6, 0.13),
    tool: box(0.06, 0.06, 0.8),
    leg: box(0.17, 0.82, 0.18),
  },
} satisfies Record<Exclude<CreatureModel, 'stag' | 'donkey'>, Record<string, BufferGeometry>>;

const KNOWN_MODELS: ReadonlySet<string> = new Set([...Object.keys(geometry), 'stag', 'donkey']);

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

function buildSnake(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.snake;
  // A coiled S of shrinking segments behind the raised head.
  const segments = 14;
  for (let i = 0; i < segments; i++) {
    const t = i / (segments - 1);
    const part = mesh(g.segment, i % 3 === 0 ? trim : main);
    const s = 1.15 - t * 0.6;
    part.scale.set(s, s * 0.8, s * 1.4);
    part.position.set(Math.sin(t * 5.2) * 0.22, 0.09 * s, 0.25 - t * 1.1);
    body.add(part);
  }
  const neck = mesh(g.segment, main);
  neck.position.set(0, 0.2, 0.38);
  neck.scale.set(0.9, 1.2, 0.9);
  const head = mesh(g.head, main);
  head.position.set(0, 0.3, 0.5);
  head.rotation.x = 0.15;
  const tongue = mesh(g.tongue, trim);
  tongue.position.set(0, 0.27, 0.68);
  const eyeL = mesh(g.eye, trim);
  eyeL.position.set(-0.08, 0.34, 0.56);
  const eyeR = mesh(g.eye, trim);
  eyeR.position.set(0.08, 0.34, 0.56);
  body.add(neck, head, tongue, eyeL, eyeR);
  return [];
}

function buildFrog(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.frog;
  const torso = mesh(g.body, main);
  torso.scale.set(1, 0.7, 1.1);
  torso.position.set(0, 0.22, 0);
  const head = mesh(g.head, main);
  head.position.set(0, 0.3, 0.22);
  const eyeL = mesh(g.eye, trim);
  eyeL.position.set(-0.11, 0.38, 0.22);
  const eyeR = mesh(g.eye, trim);
  eyeR.position.set(0.11, 0.38, 0.22);
  body.add(torso, head, eyeL, eyeR);
  const legs: LegRig[] = [];
  for (const side of [-1, 1]) {
    const thigh = mesh(g.thigh, main);
    thigh.position.set(0, 0, -0.05);
    const foot = mesh(g.foot, trim);
    foot.position.set(side * 0.04, -0.08, 0.08);
    legs.push(
      leg(body, side * 0.22, 0.14, -0.14, [thigh, foot], { phase: 0, axis: 'x', rest: -0.2 }),
    );
    const arm = mesh(g.arm, trim);
    arm.position.y = -0.08;
    legs.push(leg(body, side * 0.15, 0.16, 0.16, [arm], { phase: Math.PI, axis: 'x', rest: 0.3 }));
  }
  return legs;
}

function buildWasp(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.wasp;
  // It hovers: everything floats about a metre up.
  const hover = 0.95;
  const thorax = mesh(g.thorax, trim);
  thorax.position.set(0, hover, 0.1);
  const head = mesh(g.head, trim);
  head.position.set(0, hover + 0.03, 0.32);
  const abdomen = mesh(g.abdomen, main);
  abdomen.rotation.x = -Math.PI / 2 - 0.35;
  abdomen.position.set(0, hover - 0.1, -0.24);
  body.add(thorax, head, abdomen);
  for (let i = 0; i < 2; i++) {
    const band = mesh(g.band, trim);
    band.rotation.x = Math.PI / 2 - 0.35;
    band.position.set(0, hover - 0.06 - i * 0.07, -0.16 - i * 0.14);
    band.scale.setScalar(1 - i * 0.18);
    body.add(band);
  }
  const sting = mesh(g.sting, trim);
  sting.rotation.x = -Math.PI / 2 - 0.35;
  sting.position.set(0, hover - 0.28, -0.52);
  body.add(sting);
  const legs: LegRig[] = [];
  for (const side of [-1, 1]) {
    // Wings sweep sideways (the walk swing makes them buzz).
    const wing = mesh(g.wing, main);
    wing.position.set(side * 0.18, 0, 0);
    wing.material = trim;
    legs.push(
      leg(body, side * 0.08, hover + 0.14, 0.08, [wing], {
        phase: side > 0 ? 0 : Math.PI,
        axis: 'y',
        rest: side * 0.2,
      }),
    );
    const limb = mesh(g.leg, trim);
    limb.rotation.x = 0.9;
    limb.position.set(side * 0.06, hover - 0.12, 0.05);
    body.add(limb);
  }
  return legs;
}

function buildDeer(
  body: Group,
  main: MeshLambertMaterial,
  trim: MeshLambertMaterial,
  antlers: boolean,
  scale: number,
): LegRig[] {
  const g = geometry.deer;
  const root = new Group();
  root.scale.setScalar(scale);
  body.add(root);
  const torso = mesh(g.body, main);
  torso.position.set(0, 0.86, 0);
  const neck = mesh(g.neck, main);
  neck.position.set(0, 1.12, 0.4);
  neck.rotation.x = 0.45;
  const head = mesh(g.head, main);
  head.position.set(0, 1.36, 0.56);
  const earL = mesh(g.ear, trim);
  earL.position.set(-0.1, 1.48, 0.5);
  earL.rotation.z = 0.5;
  const earR = mesh(g.ear, trim);
  earR.position.set(0.1, 1.48, 0.5);
  earR.rotation.z = -0.5;
  const tail = mesh(g.tail, trim);
  tail.position.set(0, 0.98, -0.45);
  root.add(torso, neck, head, earL, earR, tail);
  if (antlers) {
    for (const side of [-1, 1]) {
      const beam = mesh(g.tine, trim);
      beam.position.set(side * 0.12, 1.65, 0.48);
      beam.rotation.set(-0.3, 0, side * -0.55);
      const tine = mesh(g.tine, trim);
      tine.scale.setScalar(0.6);
      tine.position.set(side * 0.24, 1.8, 0.56);
      tine.rotation.set(0.4, 0, side * -0.2);
      const tine2 = mesh(g.tine, trim);
      tine2.scale.setScalar(0.5);
      tine2.position.set(side * 0.3, 1.92, 0.42);
      tine2.rotation.set(-0.5, 0, side * -0.9);
      root.add(beam, tine, tine2);
    }
  }
  return quadrupedLegs(root, g.leg, trim, 0.66, 0.12, 0.33);
}

function buildFox(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.fox;
  const torso = mesh(g.body, main);
  torso.position.set(0, 0.42, 0);
  const head = mesh(g.head, main);
  head.position.set(0, 0.56, 0.42);
  const snout = mesh(g.snout, trim);
  snout.position.set(0, 0.52, 0.6);
  const earL = mesh(g.ear, trim);
  earL.position.set(-0.07, 0.72, 0.4);
  const earR = mesh(g.ear, trim);
  earR.position.set(0.07, 0.72, 0.4);
  const tail = mesh(g.tail, main);
  tail.rotation.x = -Math.PI / 2 + 0.5;
  tail.position.set(0, 0.42, -0.6);
  const tip = mesh(g.tip, trim);
  tip.position.set(0, 0.32, -0.85);
  body.add(torso, head, snout, earL, earR, tail, tip);
  return quadrupedLegs(body, g.leg, trim, 0.3, 0.09, 0.26);
}

function buildBull(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.bull;
  const torso = mesh(g.body, main);
  torso.position.set(0, 1.0, 0);
  const hump = mesh(g.hump, main);
  hump.position.set(0, 1.42, 0.32);
  const head = mesh(g.head, main);
  head.position.set(0, 1.0, 0.96);
  const muzzle = mesh(g.muzzle, trim);
  muzzle.position.set(0, 0.86, 1.24);
  const hornL = mesh(g.horn, trim);
  hornL.position.set(-0.3, 1.24, 0.98);
  hornL.rotation.set(0.3, 0, 1.1);
  const hornR = mesh(g.horn, trim);
  hornR.position.set(0.3, 1.24, 0.98);
  hornR.rotation.set(0.3, 0, -1.1);
  const tail = mesh(g.tail, trim);
  tail.position.set(0, 1.05, -0.78);
  tail.rotation.x = 0.2;
  body.add(torso, hump, head, muzzle, hornL, hornR, tail);
  return quadrupedLegs(body, g.leg, trim, 0.62, 0.28, 0.55);
}

function buildPerson(body: Group, main: MeshLambertMaterial, trim: MeshLambertMaterial): LegRig[] {
  const g = geometry.person;
  const torso = mesh(g.torso, main);
  torso.position.y = 1.13;
  const head = mesh(g.head, main);
  head.position.y = 1.64;
  const scarf = mesh(g.scarf, trim);
  scarf.position.y = 1.5;
  const armL = mesh(g.arm, main);
  armL.position.set(-0.29, 1.12, 0);
  const armR = mesh(g.arm, main);
  armR.position.set(0.29, 1.12, 0);
  const tool = mesh(g.tool, trim);
  tool.position.set(0.29, 0.86, 0.3);
  body.add(torso, head, scarf, armL, armR, tool);
  return [-0.12, 0.12].map((x, i) => {
    const shin = mesh(g.leg, trim);
    shin.position.y = -0.41;
    return leg(body, x, 0.82, 0, [shin], { phase: i * Math.PI, axis: 'x', rest: 0 });
  });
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
  snake: { build: buildSnake, height: 0.45, radius: 0.55 },
  frog: { build: buildFrog, height: 0.48, radius: 0.35 },
  wasp: { build: buildWasp, height: 1.3, radius: 0.45 },
  deer: { build: (b, m, t) => buildDeer(b, m, t, false, 1), height: 1.6, radius: 0.55 },
  stag: { build: (b, m, t) => buildDeer(b, m, t, true, 1.18), height: 2.3, radius: 0.7 },
  fox: { build: buildFox, height: 0.8, radius: 0.45 },
  bull: { build: buildBull, height: 1.7, radius: 0.95 },
  donkey: { build: (b, m, t) => buildDeer(b, m, t, false, 0.95), height: 1.5, radius: 0.55 },
  person: { build: buildPerson, height: 1.8, radius: 0.4 },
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
