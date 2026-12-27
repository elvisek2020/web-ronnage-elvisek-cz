/** P4 (docs/milestones/T2.md §7.4, 6): the arena of the stone Zpátky is a ring of wet pebbles. It lies there for everybody and at every quality; one draw call. */
import { Mesh } from 'three';
import { plain, roofMaterial } from '../figures/roofs';
import { PropSink } from '../town/prop-sink';

const COUNT = 118;
const COLORS = [0x2f3b3e, 0x46565a, 0x394a4d, 0x5d6d70] as const;
/** Always the same ring. */
const chance = (i: number, salt: number): number => {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

export function pebbleRing(
  { radius, x, z }: { readonly x: number; readonly z: number; readonly radius: number },
  heightAt: (x: number, z: number) => number,
): Mesh {
  const sink = new PropSink();
  sink.place(0, 0, 0, 0, 0.31);
  for (let i = 0; i < COUNT; i += 1) {
    const angle = ((i + 0.6 * (chance(i, 1) - 0.5)) / COUNT) * Math.PI * 2;
    const r = radius + (chance(i, 2) - 0.5) * 0.7;
    const [px, pz] = [x + Math.sin(angle) * r, z + Math.cos(angle) * r];
    const size = 0.14 + 0.2 * chance(i, 3) ** 2;
    sink.blob(
      [size * (1 + 0.5 * chance(i, 4)), size * 0.55, size],
      [px, heightAt(px, pz) + size * 0.2, pz],
      COLORS[Math.floor(chance(i, 5) * COLORS.length)]!,
      // They are wet: a little of the sky at every hour.
      { noAo: true, glow: 0.22 },
    );
  }
  const mesh = new Mesh(plain(sink.build()!), roofMaterial());
  mesh.name = 'encounters:pebbles';
  mesh.receiveShadow = true;
  return mesh;
}
