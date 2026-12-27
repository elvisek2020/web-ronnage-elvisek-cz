import type { BufferAttribute } from 'three';
import { describe, expect, it } from 'vitest';
import type { StepNow } from '../../events/step-now';
import { DragTrack, trackLine, trackOf } from './drag-track';

const until = { phase: 'flood', after_s: 0 };
const boat = { id: 'stranded', kind: 'defend', place: { x: 0, z: 0, radius: 9 }, until };
const hunt = { id: 'dragged', kind: 'hunt', place: { x: 0, z: 100, radius: 9 }, until };
const now = (step: object, open = true) =>
  ({ open, step, chain: { id: 'event.sea', steps: [boat, hunt] } }) as unknown as StepNow;

describe('the track in the sand (P5)', () => {
  it('leads from the boat to those who dragged its load, only while that step is open', () => {
    expect(trackOf(now(hunt))).toEqual({
      key: 'event.sea:dragged',
      from: boat.place,
      to: hunt.place,
    });
    expect([trackOf(now(boat)), trackOf(now(hunt, false)), trackOf(null)]).toEqual([
      null,
      null,
      null,
    ]);
    // A hunt of the old chain has no sea that ends it.
    expect(trackOf(now({ ...hunt, until: undefined }))).toBeNull();
  });

  it('has no gaps, winds a little and ends where it should', () => {
    const line = trackLine({ from: boat.place, to: hunt.place });
    expect(line[0]).toMatchObject({ x: 0, z: 0 });
    expect(line.at(-1)!.x).toBeCloseTo(0);
    expect(line.at(-1)!.z).toBeCloseTo(100);
    const gaps = line.slice(1).map((p, i) => Math.hypot(p.x - line[i]!.x, p.z - line[i]!.z));
    expect(Math.max(...gaps)).toBeLessThan(1.3);
    expect(Math.max(...line.map(({ x }) => Math.abs(x)))).toBeGreaterThan(2);
  });

  it('lies on the ground, fades in, and fades out where it lay', () => {
    const track = new DragTrack();
    track.set(trackOf(now(hunt)), false);
    track.update(1, (x) => x / 10);
    const { geometry, material } = track.mesh;
    expect([track.mesh.visible, material.opacity]).toEqual([true, 0.5]);
    const at = geometry.getAttribute('position') as BufferAttribute;
    for (let i = 0; i < at.count; i += 7) expect(at.getY(i)).toBeCloseTo(at.getX(i) / 10 + 0.035);
    track.set(null, false);
    track.update(0.2, () => 0);
    expect(track.mesh.visible).toBe(true);
    expect(track.mesh.geometry).toBe(geometry);
    track.update(5, () => 0);
    expect(track.mesh.visible).toBe(false);
  });
});
