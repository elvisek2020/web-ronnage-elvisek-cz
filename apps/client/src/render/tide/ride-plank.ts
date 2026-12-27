/**
 * P1 (docs/milestones/T1.md §7.4, 9): what a character sits on while a current carries it: a plank and a short wake. Everybody sees it
 * (`PlayerSnapshot.ride`); it hangs on the figure (`render/players.ts`) and looks where the figure looks (+z).
 */
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
} from 'three';
import { PropSink } from '../town/prop-sink';
import { drawOnceCovered } from '../warm-draw';

/** The rider sits so high over the water (m). */
export const PLANK_M = 0.09;
const LONG_M = 1.9;
const WAKE_M = 2.6;

let shared: { readonly plank: Mesh; readonly wake: Mesh } | null = null;

/** Two arms of foam that open behind the plank and fade. */
function wakeGeometry(): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  for (const side of [-1, 1]) {
    const first = positions.length / 3;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const z = LONG_M * 0.3 - t * (WAKE_M + LONG_M * 0.6);
      const x = side * (0.3 + 0.62 * t);
      const fade = 0.75 * (1 - t) ** 1.4;
      positions.push(x, 0, z, x + side * (0.09 + 0.16 * t), 0, z);
      colors.push(1, 1, 1, fade, 1, 1, 1, 0);
      const at = first + i * 2;
      if (i < 6) index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
  geometry.setAttribute('color', new BufferAttribute(Float32Array.from(colors), 4));
  geometry.setIndex(index);
  return geometry;
}

function parts(): NonNullable<typeof shared> {
  if (shared) return shared;
  const s = new PropSink();
  for (const x of [-0.17, 0.17])
    s.box(0.32, 0.07, LONG_M - Math.abs(x + 0.17) * 0.5, [x, -0.035, 0], 0x9a7a55, { noAo: true });
  for (const z of [-0.6, 0.6]) s.box(0.62, 0.05, 0.12, [0, 0.0, z], 0x6f5538, { noAo: true });
  const plank = new Mesh(s.build()!, new MeshLambertMaterial({ vertexColors: true }));
  plank.castShadow = true;
  const wake = new Mesh(
    wakeGeometry(),
    new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: 2 }),
  );
  wake.position.y = 0.03 - PLANK_M;
  wake.renderOrder = 3;
  shared = { plank, wake };
  return shared;
}

/** A new one per rider; shape and material are everybody's, so nothing is to be disposed of. */
export function createRidePlank(): Group {
  const group = new Group();
  group.name = 'tide:plank';
  const { plank, wake } = parts();
  group.add(plank.clone(), wake.clone());
  return group;
}

/** One that nobody sees: a current takes somebody along at any moment, and he must not sit on nothing until the shaders of his plank are there. */
export function warmRidePlank(): Group {
  const group = createRidePlank();
  group.name = 'tide:plank_warm';
  group.visible = false;
  for (const part of group.children) drawOnceCovered(part as Mesh);
  return group;
}

/** How the plank rocks at `nowMs` (radians). Pure. */
export const rockOf = (nowMs: number): { readonly pitch: number; readonly roll: number } => ({
  pitch: 0.035 * Math.sin(nowMs / 410),
  roll: 0.06 * Math.sin(nowMs / 530 + 0.7),
});
