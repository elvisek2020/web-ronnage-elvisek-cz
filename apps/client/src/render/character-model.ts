/**
 * Placeholder character model for the lobby preview (M4.4 §3.4): the same low-poly primitives and
 * proportions as the in-world figures (`players.ts`: body cylinder, shoulders, icosahedron head,
 * nose cone, skin `#e2c29f`, trim = class colour × 0.6), tinted with the class colour.
 * Deliberately a separate builder for now (players.ts is not touched in M4.4 to keep the M4.2
 * merge simple); M4.3 swaps both for real models behind this function. Unlike the world figures
 * the model owns its geometries and materials, so `dispose()` frees everything.
 */
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshLambertMaterial,
} from 'three';
import { safeColor } from '../util/color';

// Proportions mirror players.ts (keep them in sync until M4.3 replaces both).
const BODY_HEIGHT = 1.25;
const HEAD_Y = BODY_HEIGHT + 0.3;
const HEAD_RADIUS = 0.27;
const SKIN = 0xe2c29f;
const TRIM_FACTOR = 0.6;

/** Height of the top of the head above the feet (m); frames the preview camera. */
export const CHARACTER_MODEL_HEIGHT = HEAD_Y + HEAD_RADIUS;
/** Breathing bob: amplitude (m; the offset stays within 0 … 2 × amplitude ≤ 2 cm) and period (s). */
export const IDLE_BOB_AMPLITUDE_M = 0.008;
export const IDLE_BOB_PERIOD_S = 3.2;

export interface CharacterModel {
  /** Root to add to a scene; feet at y = 0, facing +Z. */
  readonly root: Group;
  /** Re-tints the model (class colour `#rrggbb`). */
  setColor(color: string): void;
  /** Idle animation step (breathing/bob), `timeS` = seconds since start. */
  animate(timeS: number): void;
  /** Frees the model's own geometries/materials. */
  dispose(): void;
}

/** Vertical offset of the idle bob at `timeS`: 0 at rest, at most 2 × amplitude. */
export function idleBobOffset(timeS: number): number {
  if (!Number.isFinite(timeS)) return 0;
  return IDLE_BOB_AMPLITUDE_M * (1 - Math.cos((2 * Math.PI * timeS) / IDLE_BOB_PERIOD_S));
}

export function buildCharacterModel(color: string): CharacterModel {
  const bodyGeometry = new CylinderGeometry(0.3, 0.48, BODY_HEIGHT, 7);
  const shouldersGeometry = new CylinderGeometry(0.42, 0.34, 0.22, 7);
  const headGeometry = new IcosahedronGeometry(HEAD_RADIUS, 0);
  const noseGeometry = new ConeGeometry(0.09, 0.32, 5);
  const geometries = [bodyGeometry, shouldersGeometry, headGeometry, noseGeometry];

  const bodyMaterial = new MeshLambertMaterial({ flatShading: true });
  const trimMaterial = new MeshLambertMaterial({ flatShading: true });
  const skinMaterial = new MeshLambertMaterial({ color: SKIN, flatShading: true });
  const materials = [bodyMaterial, trimMaterial, skinMaterial];

  const root = new Group();
  root.name = 'character-model';
  // Everything that bobs; the root stays on the ground.
  const body = new Group();

  const torso = new Mesh(bodyGeometry, bodyMaterial);
  torso.position.y = BODY_HEIGHT / 2;
  const shoulders = new Mesh(shouldersGeometry, trimMaterial);
  shoulders.position.y = BODY_HEIGHT - 0.05;
  const head = new Mesh(headGeometry, skinMaterial);
  head.position.y = HEAD_Y;
  // The nose cone points along +Z (the facing), as on the world figures.
  const nose = new Mesh(noseGeometry, trimMaterial);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, HEAD_Y, 0.3);
  body.add(torso, shoulders, head, nose);
  root.add(body);

  const setColor = (next: string): void => {
    const base = new Color(safeColor(next));
    bodyMaterial.color.copy(base);
    trimMaterial.color.copy(base).multiplyScalar(TRIM_FACTOR);
  };
  setColor(color);

  let disposed = false;
  return {
    root,
    setColor,
    animate(timeS) {
      body.position.y = idleBobOffset(timeS);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
