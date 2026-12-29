/**
 * H1 (docs/modules/client-castle.md „Co ustoupí“): what of the castle gives way to the camera, measured on a walk through every room, up every stair, all round on
 * the walls and up the tower, from every side, at every tilt, near and far.
 */
import { CASTLE, castlePlaceAt } from '@ronnage/shared';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { ROOF_FADE_FOCUS_LIFT_M } from '../world/roof-fade';
import { SEE_LOW_M } from '../world/see-through';
import {
  CASTLE_FADE_SLOTS,
  CastleCut,
  cutOf,
  givesWay,
  hidesCharacter,
  isIn,
  roomAt,
  type CastlePiece,
} from './castle-cut';
import {
  allTriangles,
  bodyOf,
  byId,
  cameraOf,
  feetOf,
  heightOf,
  hits,
  pieces,
  WALKS,
  type Triangle,
} from './castle-testing';

const { x: CX, z: CZ, court: COURT } = CASTLE;
/** Nearest, as the game begins, and as far as a hand usually goes (m). */
const METRES = [10, 22, 40];
const PITCHES = [10, 20, 33, 45, 65, 88];
const at = (x: number, z: number) => new Vector3(CX + x, heightOf(CX + x, CZ + z), CZ + z);
const slotsOf = (count = CASTLE_FADE_SLOTS) => Array.from({ length: count }, () => new Vector3());
const nameOf = (focus: Vector3, view: string) =>
  `${(focus.x - CX).toFixed(1)}, ${(focus.z - CZ).toFixed(1)} from ${view}`;

/** Pieces that found a place, with the height they end at: what the shader gets, in one step. */
function goneAt(camera: Vector3, focus: Vector3): Map<number, number> {
  const slots = slotsOf();
  new CastleCut(pieces, slots).update(camera, focus, 1);
  return new Map(slots.filter(({ x }) => x !== 0).map(({ x, z }) => [x, z]));
}

/** Nothing of the character is in the picture, and at least a part of what hides it is higher than one and a half figures. */
function isLost(focus: Vector3, yaw: number, pitch: number, metres: number): boolean {
  const camera = cameraOf(focus, yaw, pitch, metres);
  const gone = goneAt(camera, focus);
  let high = false;
  for (const point of bodyOf(focus, camera)) {
    let hidden = false;
    hits(point, camera, ({ id }, y) => {
      const height = gone.get(id);
      if (height !== undefined && y - (byId.get(id) as CastlePiece).base >= height) return false;
      hidden = true;
      high ||= y > focus.y + SEE_LOW_M;
      return high;
    });
    if (!hidden) return false;
  }
  return high;
}

/** The line from the camera to the character runs over the ground plan of the piece. */
function isBetween(piece: CastlePiece, camera: Vector3, focus: Vector3): boolean {
  for (let i = 0; i <= 200; i++) {
    const t = i / 200;
    const [x, z] = [camera.x + (focus.x - camera.x) * t, camera.z + (focus.z - camera.z) * t];
    for (const box of [piece, ...(piece.parts ?? [])])
      if (Math.abs(x - box.x) <= box.halfX + 0.1 && Math.abs(z - box.z) <= box.halfZ + 0.1)
        return true;
  }
  return false;
}

describe('what gives way on a walk through the whole castle', () => {
  it('the walk is one a character can take, and it comes everywhere', () => {
    for (const [name, walk] of Object.entries(WALKS))
      for (const { x, z } of feetOf(walk, 0.5))
        expect(['floor', 'court'], `${name} ${x - CX}, ${z - CZ}`).toContain(castlePlaceAt(x, z));
    const been = new Set(
      Object.values(WALKS)
        .flatMap((walk) => feetOf(walk, 1))
        .map((focus) => roomAt(focus)?.id),
    );
    expect(been.size).toBe(7);
  });

  const measured = Object.entries(WALKS).map(([name, walk]) => {
    const found = { views: 0, low: [], beside: [], hidden: [], over: [] } as {
      views: number;
      low: string[];
      beside: string[];
      hidden: string[];
      over: string[];
    };
    for (const focus of feetOf(walk, 2))
      for (const metres of METRES)
        for (const pitch of PITCHES)
          for (let yaw = 0; yaw < 360; yaw += 20) {
            const camera = cameraOf(focus, yaw, pitch, metres);
            const view = nameOf(focus, `${yaw}/${pitch}/${metres}`);
            const gone = goneAt(camera, focus);
            const low = focus.y + SEE_LOW_M;
            const inside = roomAt(focus) !== null;
            found.views++;
            for (const id of gone.keys()) {
              const piece = byId.get(id) as CastlePiece;
              // What stands on a wall that is higher goes with it: its windows, its piers.
              if (piece.on && gone.has(piece.on.id)) continue;
              if (Math.max(piece.yMax, ...(piece.parts ?? []).map(({ yMax }) => yMax)) <= low)
                found.low.push(`${view} ${piece.kind} ${id}`);
              if (inside && piece.kind === 'roof') continue;
              const [dx, dz] = [camera.x - focus.x, camera.z - focus.z].map(
                (d) => (3 * d) / Math.hypot(camera.x - focus.x, camera.z - focus.z),
              ) as [number, number];
              // Out in the court, with the camera in the house: the ground beside the character counts as well.
              const isWall = piece.kind === 'wall' || piece.on?.kind === 'wall';
              const seen = isWall && !inside ? [0, -1, 1] : [0];
              const between = seen.some((side) => {
                const to = new Vector3(focus.x - dz * side, focus.y, focus.z + dx * side);
                return (
                  isBetween(piece, camera, to) || (piece.on && isBetween(piece.on, camera, to))
                );
              });
              if (!between) found.beside.push(`${view} ${piece.kind} ${id}`);
            }
            const chest = new Vector3(focus.x, focus.y + ROOF_FADE_FOCUS_LIFT_M + 0.3, focus.z);
            let by = 0;
            const hides = ({ id }: Triangle, y: number) => {
              const height = gone.get(id);
              const stays = height === undefined || y - (byId.get(id) as CastlePiece).base < height;
              // Over a parapet one looks, or one sees the head: that is the rule, not a fault.
              return stays && y > low && ((by = id), true);
            };
            if (hits(chest, camera, hides)) found.hidden.push(`${view} ${by}`);
          }
    return { name, ...found };
  });
  const some = (all: readonly string[]) =>
    all.filter((_, k) => k % Math.ceil(all.length / 12) === 0).join(' | ');

  it('nothing that ends lower than one and a half figures ever vanishes', () => {
    for (const { name, low } of measured) expect(low, name).toEqual([]);
  });

  it('what vanishes stands between the camera and the character, never behind it nor beside its way', () => {
    for (const { name, beside } of measured) expect(beside.slice(0, 5), name).toEqual([]);
  });

  it('one sees the character: nothing higher than that stays before it', () => {
    const [views, hidden] = [
      measured.reduce((sum, one) => sum + one.views, 0),
      measured.reduce((sum, one) => sum + one.hidden.length, 0),
    ];
    expect(views).toBeGreaterThan(100_000);
    expect(hidden / views).toBeLessThan(0.007);
    for (const { name, hidden: own, views: all } of measured)
      expect(own.length / all, `${name}: ${some(own)}`).toBeLessThan(0.02);
  });

  it('nobody is lost for longer than a step or two, whichever way the camera looks', () => {
    // A roof hides somebody only in a few degrees, but then along a whole wall: the yaw in small steps.
    const [step, most] = [1, 2];
    const found: string[] = [];
    let [views, lost] = [0, 0];
    for (const [name, walk] of Object.entries(WALKS)) {
      const feet = feetOf(walk, step);
      for (const pitch of [35, 45, 55])
        for (let yaw = 0; yaw < 360; yaw += 2.5) {
          let run = 0;
          for (const focus of feet) {
            views++;
            run = isLost(focus, yaw, pitch, 22) ? run + 1 : 0;
            if (run > 0) lost++;
            if (run * step > most) found.push(`${name} ${nameOf(focus, `${yaw}/${pitch}`)}`);
          }
        }
    }
    expect(found).toEqual([]);
    expect(lost / views).toBeLessThan(0.0015);
  });

  it('nothing blinks: whoever walks or turns sees no piece go and come more than once', () => {
    const [back, soon] = [new Map<number, number>(), 1];
    const blinks: string[] = [];
    const watch = (name: string, way: readonly (readonly [Vector3, Vector3])[]) => {
      const cut = new CastleCut(pieces, slotsOf());
      back.clear();
      let was = new Set<number>();
      way.forEach(([camera, focus], i) => {
        cut.update(camera, focus, 1 / 30);
        const now = new Set(pieces.filter(({ id }) => cut.isGone(id)).map(({ id }) => id));
        for (const id of was) if (!now.has(id)) back.set(id, i / 30);
        for (const id of now)
          // A wall and what goes with it count once.
          if (
            !now.has(byId.get(id)?.on?.id ?? -1) &&
            !was.has(id) &&
            i / 30 - (back.get(id) ?? -9) < soon
          )
            blinks.push(`${name} ${nameOf(focus, String(id))}`);
        was = now;
      });
    };
    let ways = 0;
    for (const [name, walk] of Object.entries(WALKS)) {
      // Nine metres in a second, thirty pictures.
      const feet = feetOf(walk, 0.3);
      for (const metres of [10, 22])
        for (const pitch of [20, 45])
          for (let yaw = 0; yaw < 360; yaw += 45, ways++)
            watch(
              `${name} ${yaw}/${pitch}/${metres}`,
              feet.map((focus) => [cameraOf(focus, yaw, pitch, metres), focus] as const),
            );
      for (const focus of feetOf(walk, 8))
        for (const [pitch, metres] of [
          [20, 10],
          [45, 22],
        ] as const) {
          ways++;
          watch(
            `${name} turning ${pitch}/${metres}`,
            Array.from({ length: 120 }, (_, i) => [cameraOf(focus, i * 3, pitch, metres), focus]),
          );
        }
    }
    // Once in ten walks: at a corner of the way, where it is needed again.
    expect(blinks.length / ways, some(blinks)).toBeLessThan(0.12);
  });

  it('nor does a hand that trembles at the edge of a wall make it blink', () => {
    const focus = at(20, -4);
    const cut = new CastleCut(pieces, slotsOf());
    let changes = 0;
    let was = '';
    for (let i = 0; i < 300; i++) {
      // At the corner of the tower.
      cut.update(cameraOf(focus, 20.5 + Math.sin(i * 1.7) * 0.6, 33, 22), focus, 1 / 60);
      const now = pieces
        .filter(({ id }) => cut.isGone(id))
        .map(({ id }) => id)
        .join();
      if (i > 0 && now !== was) changes++;
      was = now;
    }
    expect(changes).toBeLessThanOrEqual(2);
  });
});

describe('the shape of a piece', () => {
  it('nothing of a roof or of the gate is drawn outside of what the rule knows of it', () => {
    const outside: string[] = [];
    let seen = 0;
    for (const { id, p } of allTriangles()) {
      const piece = byId.get(id);
      if (piece?.kind !== 'roof' && piece?.kind !== 'gate') continue;
      const corners = [0, 3, 6].map((i) => p.slice(i, i + 3) as [number, number, number]);
      const middle = [0, 1, 2].map((i) => (p[i]! + p[i + 3]! + p[i + 6]!) / 3);
      for (const [x, y, z] of [...corners, middle as [number, number, number]]) {
        // The battered foot of the gate is lower than a figure, and the finials are thinner than an arm.
        if (y < COURT + SEE_LOW_M) continue;
        // Through the bars of the raised portcullis one sees.
        if (piece.kind === 'gate' && Math.abs(x - CX) < 2.6 && y < COURT + 4.6) continue;
        seen++;
        if (!isIn(piece, x, y, z, 0.16))
          outside.push(`${id} ${[x - CX, y - COURT, z - CZ].map((n) => n.toFixed(2)).join()}`);
      }
    }
    expect(seen).toBeGreaterThan(5000);
    expect(outside).toEqual([]);
  });
});

describe('what the owner saw', () => {
  const HOUSE = new Set<CastlePiece['kind']>(['wall', 'roof']);
  const gone = (focus: Vector3, yaw: number, pitch: number, metres: number) =>
    [...goneAt(cameraOf(focus, yaw, pitch, metres), focus).keys()].map(
      (id) => byId.get(id) as CastlePiece,
    );
  const everywhere = (focus: Vector3, check: (all: CastlePiece[], view: string) => void) => {
    for (const metres of METRES)
      for (const pitch of PITCHES)
        for (let yaw = 0; yaw < 360; yaw += 10)
          check(gone(focus, yaw, pitch, metres), `${yaw}/${pitch}/${metres}`);
  };

  it('walking on the western wall: the battlements stay (note 1)', () => {
    everywhere(at(-34.6, 11.1), (all, view) =>
      expect(
        all.filter(({ kind }) => kind === 'rim' || kind === 'mass'),
        view,
      ).toEqual([]),
    );
  });

  it('at the head of the stairs and on the tower: the rails and the way round stay (notes 3 and 12)', () => {
    const own = (focus: Vector3) =>
      pieces.filter(
        (piece) => piece.kind === 'rim' && piece.yMax < focus.y + SEE_LOW_M && piece.yMax > focus.y,
      );
    for (const focus of [at(16.9, 23.5), at(29.3, 3.3)]) {
      expect(own(focus).length).toBeGreaterThan(0);
      everywhere(focus, (all, view) =>
        expect(
          all.filter((piece) => own(focus).includes(piece)),
          view,
        ).toEqual([]),
      );
    }
  });

  it('whoever faces the wall of the palace sees that wall, with the camera behind (note 7)', () => {
    const focus = at(12.8, -9.5);
    for (const metres of METRES)
      for (const pitch of [10, 20, 33, 45])
        for (let yaw = -80; yaw <= 80; yaw += 5)
          expect(
            gone(focus, yaw, pitch, metres).filter(({ kind, z }) => HOUSE.has(kind) && z < focus.z),
            `${yaw}/${pitch}/${metres}`,
          ).toEqual([]);
    // Along it, close to its piers and door frames, one sees the character, and the wall stays.
    const wall = pieces.find(
      ({ kind, x, z, halfX }) =>
        kind === 'wall' && Math.abs(z - focus.z) < 1 && halfX === 8 && x > CX,
    ) as CastlePiece;
    for (const beside of [focus, at(12.8, -9), at(12.8, -8.5)])
      for (const metres of [12, 22])
        for (const pitch of [25, 33, 45])
          for (const from of [85, 260])
            for (let yaw = from; yaw <= from + (from === 85 ? 20 : 15); yaw++)
              expect(isLost(beside, yaw, pitch, metres), `${yaw}/${pitch}/${metres}`).toBe(false);
    for (const metres of METRES)
      for (const yaw of [90, 270])
        expect(gone(focus, yaw, 25, metres).includes(wall), `${yaw}/${metres}`).toBe(false);
    // From inside the house it is in the way.
    expect(gone(focus, 180, 20, 10).some(({ kind }) => kind === 'wall')).toBe(true);
  });
});

describe('the places in the shader', () => {
  it('when there are more pieces than places, those that hide the character come first, also before one that has a place', () => {
    const slots = slotsOf(2);
    const focus = new Vector3(CX + 3.3, COURT + 0.4, CZ - 13.8);
    const camera = cameraOf(focus, 240, 10, 48);
    const ways = pieces.filter((piece) => givesWay(piece, roomAt(focus), camera, focus));
    const urgent = new Set(
      ways.filter((piece) => hidesCharacter(piece, camera, focus)).map(({ id }) => id),
    );
    expect(urgent.size).toBeGreaterThan(2);
    slots[0]!.set(pieces.find(({ id }) => !urgent.has(id))!.id, 1, 0);
    new CastleCut(pieces, slots).update(camera, focus, 0.1);
    expect(slots.every(({ x }) => urgent.has(x))).toBe(true);
  });

  it('takes the roof from whoever is inside, and leaves the steps under whoever climbs the tower', () => {
    const inHall = new Vector3(CX + 10, COURT + 0.4, CZ - 16);
    const above = cameraOf(inHall, 0, 45, 22);
    const roof = pieces.find(({ kind }) => kind === 'roof') as CastlePiece;
    expect(roomAt(inHall)?.id).toBe('hall');
    expect(givesWay(roof, roomAt(inHall), above, inHall)).toBe(true);
    expect(cutOf(roof, inHall)).toBe(0);
    // From the north the tower stands between: it ends under the feet of whoever is on its first flight.
    const onStairs = at(25.5, 10.3);
    const north = cameraOf(onStairs, 180, 35, 22);
    const ways = pieces.filter((piece) => givesWay(piece, null, north, onStairs));
    expect(ways.length).toBeGreaterThan(0);
    for (const piece of ways.filter(({ kind }) => kind === 'mass')) {
      const top = piece.base + cutOf(piece, onStairs);
      expect(top).toBeLessThan(onStairs.y);
      expect(top).toBeGreaterThan(onStairs.y - 0.5);
    }
  });

  it('one sees through an open door and along the passage under the gate', () => {
    const inGate = at(0, 28);
    const ways = (yaw: number, pitch: number) =>
      pieces.filter((piece) => givesWay(piece, null, cameraOf(inGate, yaw, pitch, 22), inGate));
    expect(ways(0, 15).some(({ kind }) => kind === 'gate')).toBe(false);
    expect(ways(180, 15).some(({ kind }) => kind === 'gate')).toBe(false);
    expect(ways(90, 45).some(({ kind }) => kind === 'gate')).toBe(true);
  });

  it('eases into its slots and gives them back', () => {
    const slots = slotsOf();
    const cut = new CastleCut(pieces, slots);
    const focus = new Vector3(CX + 10, COURT + 0.4, CZ - 16);
    const camera = cameraOf(focus, 0, 45, 22);
    cut.update(camera, focus, 0.1);
    expect(cut.count).toBeGreaterThan(0);
    expect(slots.filter(({ x }) => x !== 0)).toHaveLength(cut.count);
    expect(Math.max(...slots.map(({ y }) => y))).toBeCloseTo(0.4);
    for (let i = 0; i < 5; i++) cut.update(camera, focus, 0.1);
    expect(Math.max(...slots.map(({ y }) => y))).toBe(1);
    const away = new Vector3(CX - 300, COURT, CZ);
    for (let i = 0; i < 5; i++) cut.update(cameraOf(away, 0, 45, 22), away, 0.1);
    expect(slots.every(({ x }) => x === 0)).toBe(true);
  });
});
