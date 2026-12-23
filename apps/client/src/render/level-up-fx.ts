/**
 * Level-up effect (M4 §7): a golden ring expanding on the ground and a few particles rising
 * around the figure for ~1.5 s. Primitive geometry only; every effect owns its materials and
 * disposes them when it ends. The timing (`levelUpFxState`) is pure and unit tested.
 *
 * M6.1: `celebrate` draws the same for a completed quest, a turquoise ring inside a golden one. A
 * level-up of the same moment (`level_up` arrives just before `quest_completed`) plays after it.
 */
import {
  AdditiveBlending,
  Group,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  RingGeometry,
  type Scene,
} from 'three';

/** Lifetime of one effect (s). */
export const LEVEL_UP_S = 1.5;
/** Ring radius grows from about 0.4 m to this (m). */
export const LEVEL_UP_RING_MAX_SCALE = 2.6;
/** How high the particles rise over the lifetime (m). */
export const LEVEL_UP_RISE_M = 2.4;
export const LEVEL_UP_PARTICLES = 10;
/** Upper bound of simultaneous effects (oldest are dropped first). */
const MAX_EFFECTS = 8;
const GOLD = 0xffd257;
const TURQUOISE = 0x5ff0dc;
/** M6.1: the turquoise ring starts this much later; a level-up waits for the end of both (ms). */
const SECOND_RING_MS = 180;
const CELEBRATION_MS = 1_150;
/** M6.1: a level-up younger than this belongs to the quest completed now (ms). */
const SAME_MOMENT_MS = 400;
const RING_Y = 0.15;

export interface LevelUpFxState {
  alive: boolean;
  /** Scale of the ground ring (1 = inner radius 0.4 m). */
  ringScale: number;
  ringOpacity: number;
  /** Height of the particles above the ground (m). */
  rise: number;
  particleOpacity: number;
}

/** State of an effect `elapsedS` after it started. */
export function levelUpFxState(elapsedS: number): LevelUpFxState {
  if (!(elapsedS >= 0) || elapsedS >= LEVEL_UP_S) {
    return { alive: false, ringScale: 0, ringOpacity: 0, rise: 0, particleOpacity: 0 };
  }
  const t = elapsedS / LEVEL_UP_S;
  // Ease-out: the ring bursts outwards and slows down while fading.
  const eased = 1 - (1 - t) * (1 - t);
  return {
    alive: true,
    ringScale: 1 + (LEVEL_UP_RING_MAX_SCALE - 1) * eased,
    ringOpacity: 0.9 * (1 - t),
    rise: 0.3 + LEVEL_UP_RISE_M * t,
    particleOpacity: t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4,
  };
}

// Shared geometry (tiny, page lifetime); materials are per effect (opacity animates).
const ringGeometry = new RingGeometry(0.4, 0.55, 40);
const particleGeometry = new OctahedronGeometry(0.1, 0);

interface Effect {
  root: Group;
  ring: Mesh;
  particles: Mesh[];
  ringMaterial: MeshBasicMaterial;
  particleMaterial: MeshBasicMaterial;
  bornMs: number;
  kind: 'level' | 'quest';
}

export class LevelUpEffects {
  private readonly group = new Group();
  private readonly effects: Effect[] = [];

  constructor(scene: Scene) {
    this.group.name = 'level-up-fx';
    scene.add(this.group);
  }

  get count(): number {
    return this.effects.length;
  }

  /** M6.1: a quest was completed at the ground point `(x, y, z)`. */
  celebrate(x: number, y: number, z: number, nowMs: number): void {
    for (const effect of this.effects) {
      if (effect.kind === 'level' && nowMs - effect.bornMs < SAME_MOMENT_MS) {
        effect.bornMs = nowMs + CELEBRATION_MS;
      }
    }
    this.start(x, y, z, nowMs, GOLD, 'quest');
    this.start(x, y, z, nowMs + SECOND_RING_MS, TURQUOISE, 'quest');
  }

  /** Starts a level-up at the ground point `(x, y, z)`. */
  spawn(x: number, y: number, z: number, nowMs: number): void {
    const last = this.effects.findLast(({ kind }) => kind === 'quest');
    const free = last ? last.bornMs - SECOND_RING_MS + CELEBRATION_MS : nowMs;
    this.start(x, y, z, Math.max(nowMs, free), GOLD, 'level');
  }

  private start(
    x: number,
    y: number,
    z: number,
    bornMs: number,
    color: number,
    kind: Effect['kind'],
  ): void {
    const ringMaterial = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const particleMaterial = new MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const root = new Group();
    root.position.set(x, y, z);
    const ring = new Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = RING_Y;
    ring.renderOrder = 2;
    root.add(ring);
    const particles: Mesh[] = [];
    for (let i = 0; i < LEVEL_UP_PARTICLES; i++) {
      const particle = new Mesh(particleGeometry, particleMaterial);
      const angle = (i / LEVEL_UP_PARTICLES) * Math.PI * 2;
      // Two rings of particles at slightly different radii and phases (deterministic layout).
      const radius = i % 2 === 0 ? 0.55 : 0.8;
      particle.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      particle.userData.phase = (i % 3) * 0.12;
      particles.push(particle);
      root.add(particle);
    }
    this.group.add(root);
    this.effects.push({ root, ring, particles, ringMaterial, particleMaterial, bornMs, kind });
    while (this.effects.length > MAX_EFFECTS) this.drop(0);
  }

  update(nowMs: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const effect = this.effects[i] as Effect;
      const elapsedS = (nowMs - effect.bornMs) / 1000;
      effect.root.visible = elapsedS >= 0;
      if (elapsedS < 0) continue;
      const state = levelUpFxState(elapsedS);
      if (!state.alive) {
        this.drop(i);
        continue;
      }
      effect.ring.scale.setScalar(state.ringScale);
      effect.ringMaterial.opacity = state.ringOpacity;
      effect.particleMaterial.opacity = state.particleOpacity;
      for (const particle of effect.particles) {
        const phase = (particle.userData.phase as number | undefined) ?? 0;
        particle.position.y = Math.max(0, state.rise - phase * LEVEL_UP_RISE_M);
        particle.rotation.y = elapsedS * 4;
      }
    }
  }

  clear(): void {
    while (this.effects.length > 0) this.drop(this.effects.length - 1);
  }

  private drop(index: number): void {
    const [effect] = this.effects.splice(index, 1);
    if (!effect) return;
    effect.root.removeFromParent();
    effect.ringMaterial.dispose();
    effect.particleMaterial.dispose();
  }
}
