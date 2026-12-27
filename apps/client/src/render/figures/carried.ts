/**
 * P2 (docs/milestones/T2.md §7.4): what the Bdělí have with them beside their weapon: the lucernář a lantern in the left hand, the nosič a sack over the shoulder; the
 * bidlař holds a longer pole. Own code, no file. It hangs beside a bone and always upright, so no clip has to know it.
 */
import { type BufferGeometry, Group, Mesh, type Object3D, Vector3 } from 'three';
import { type CarriedLight, registerCarriedLight } from '../atmosphere/night-lights';
import { type Point, PropSink } from '../town/prop-sink';
import { LANTERN_LIGHT } from './lantern';
import { plain, roofMaterial } from './roofs';

export type CarriedThing = 'lantern' | 'sack' | 'pole';

const CARRIED: Readonly<Record<string, CarriedThing>> = {
  'mob.vigil_lamplighter': 'lantern',
  'mob.flood_lamplighter': 'lantern',
  'mob.vigil_poler': 'pole',
  'mob.flood_poler': 'pole',
  'mob.flood_foreman': 'pole',
  'mob.vigil_salter': 'sack',
  'mob.flood_salter': 'sack',
};

export const carriedBy = (templateId: string): CarriedThing | null =>
  Object.hasOwn(CARRIED, templateId) ? CARRIED[templateId]! : null;

/** So much longer than the spear of a guard. */
export const POLE_SCALE = 1.45;

/** The bone, from it to the thing (m, the figure looks along +z, its left hand is at +x), and its place on the figure without bones (`low`). */
const PLACES = {
  lantern: { bone: 'hand_l', from: [0.02, -0.07, 0.03], low: [0.34, 0.86, 0.12] },
  sack: { bone: 'spine_03', from: [-0.15, 0.14, -0.24], low: [-0.16, 1.32, -0.26] },
} as const satisfies Record<string, { bone: string; from: Point; low: Point }>;

const IRON = 0x3a3733;

function lantern(sink: PropSink): void {
  const bright = { noAo: true };
  sink.cyl(0.006, 0.006, 0.07, [0, -0.03, 0], IRON, bright);
  sink.cyl(0.015, 0.1, 0.06, [0, -0.09, 0], IRON, bright);
  sink.box(0.1, 0.16, 0.1, [0, -0.2, 0], 0xffd38a, { glow: 1.8, noAo: true });
  sink.box(0.15, 0.02, 0.15, [0, -0.29, 0], IRON, bright);
  for (const x of [-0.06, 0.06])
    for (const z of [-0.06, 0.06]) sink.box(0.014, 0.18, 0.014, [x, -0.2, z], IRON, bright);
}

function sack(sink: PropSink): void {
  const linen = (_x: number, y: number) => (y > 0.24 ? 0xb8a985 : 0xd6caa8);
  sink.blob([0.21, 0.28, 0.17], [0, 0, 0], linen, { detail: 1, lumpy: 0.08, noAo: true });
  sink.blob([0.07, 0.07, 0.06], [0.05, 0.29, 0.04], 0xb8a985, { noAo: true });
  sink.bar([0.05, 0.27, 0.05], [0.12, 0.2, 0.34], 0.014, 0x8a7a55, { noAo: true }, 3);
  sink.box(0.17, 0.11, 0.006, [0, -0.02, -0.172], 0xf4f1e8, { noAo: true });
}

const built = new Map<string, BufferGeometry>();

function geometryOf(kind: keyof typeof PLACES): BufferGeometry {
  let geometry = built.get(kind);
  if (!geometry) {
    const sink = new PropSink();
    sink.place(0, 0, 0, 0, 0.61);
    (kind === 'lantern' ? lantern : sack)(sink);
    geometry = plain(sink.build()!);
    built.set(kind, geometry);
  }
  return geometry;
}

const at = new Vector3();

export class Carried {
  private readonly node = new Group();
  private light: CarriedLight | null = null;

  constructor(
    private readonly kind: keyof typeof PLACES,
    private readonly root: Group,
  ) {
    this.node.name = `carried:${kind}`;
    this.node.add(new Mesh(geometryOf(kind), roofMaterial()));
    root.add(this.node);
  }

  static of(templateId: string | undefined, root: Group): Carried | null {
    const kind = carriedBy(templateId ?? '');
    return kind === 'lantern' || kind === 'sack' ? new Carried(kind, root) : null;
  }

  /** After the bones have moved. `carrierOf` = the bone, or the whole body when it has none. */
  update(
    carrierOf: (bone: string) => Object3D,
    hasBones: boolean,
    shown: boolean,
    nowMs: number,
  ): void {
    const { kind, node, root } = this;
    node.visible = shown;
    if (!shown) return this.darken();
    const { bone, from, low } = PLACES[kind];
    if (hasBones) {
      const carrier = carrierOf(bone);
      carrier.updateWorldMatrix(true, false);
      root.worldToLocal(at.setFromMatrixPosition(carrier.matrixWorld));
      node.position.set(at.x + from[0], at.y + from[1], at.z + from[2]);
    } else node.position.set(low[0], low[1], low[2]);
    if (kind !== 'lantern') return;
    node.rotation.set(Math.sin(nowMs / 700) * 0.07, 0, Math.sin(nowMs / 910) * 0.09);
    node.getWorldPosition(at);
    this.light ??= registerCarriedLight(at.x, at.y - 0.2, at.z, LANTERN_LIGHT, 4);
    this.light.move(at.x, at.y - 0.2, at.z);
  }

  private darken(): void {
    this.light?.remove();
    this.light = null;
  }

  dispose(): void {
    this.darken();
    this.node.removeFromParent();
  }
}
