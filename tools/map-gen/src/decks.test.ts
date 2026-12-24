/**
 * M6.4 points 3 and 4 (docs/milestones/M6.4.md §5): one walks on the deck one sees, up to its railings and nowhere else, and every
 * fence, wall and palisade of the zone is closed exactly where it is drawn.
 *
 * Owner: W1.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { GROUND_INDEX } from './canvas';
import {
  deckPart,
  generateGreenhollow,
  inPropFrame,
  isTurnedDeck,
  type GeneratedMap,
} from './index';
import type { PropSpec } from './world';

let generated: GeneratedMap;
let props: PropSpec[];
beforeAll(() => {
  generated = generateGreenhollow();
  props = [...generated.valleyProps, ...generated.world.props, ...generated.south.props];
}, 120_000);

const around = (prop: PropSpec, extra: number) => {
  const reach = Math.hypot(prop.width ?? 0, prop.depth ?? 0) / 2 + extra;
  return { x0: prop.x - reach, z0: prop.z - reach, x1: prop.x + reach, z1: prop.z + reach };
};

describe('decks', () => {
  it('carry on every plank inside their railings and nowhere beside them', () => {
    const { canvas } = generated;
    const decks = props.filter(isTurnedDeck);
    expect(decks.length).toBeGreaterThanOrEqual(7); // the one of Lipovec too
    for (const deck of decks) {
      const wrong: string[] = [];
      canvas.forRect(around(deck, 2), (index, x, z) => {
        const part = deckPart(deck, x, z);
        const planks =
          canvas.ground[index] === GROUND_INDEX.bridge ||
          canvas.ground[index] === GROUND_INDEX.boardwalk;
        const open = canvas.blocked[index] === 0;
        if (part === 'railing' ? open : part === 'outside' && open && planks)
          wrong.push(`${x},${z}`);
        // A post at the end of the deck may stand on a cell of it, nothing else.
        if (part === 'deck' && !open) wrong.push(`closed ${x},${z}`);
      });
      const own = wrong.filter((cell) => {
        const [x, z] = cell.replace('closed ', '').split(',').map(Number) as [number, number];
        return !decks.some((other) => other !== deck && deckPart(other, x, z) !== 'outside');
      });
      expect(
        own.length,
        `${deck.model} (${deck.x}, ${deck.z}): ${own.slice(0, 6).join(' ')}`,
      ).toBeLessThanOrEqual(2);
    }
  });

  it('cannot be left through a railing, not even over the banks', () => {
    const { canvas } = generated;
    for (const deck of props.filter((p) => isTurnedDeck(p) && p.model === 'bridge')) {
      const turn = ((deck.rotationDeg ?? 0) * Math.PI) / 180;
      const [half, side] = [(deck.width ?? 0) / 2, (deck.depth ?? 0) / 2];
      const gaps: string[] = [];
      for (let u = -half + 0.5; u <= half - 0.5; u += 0.05)
        for (const s of [-1, 1]) {
          let closed = false;
          for (let v = side - 0.8; v <= side + 0.8 && !closed; v += 0.02) {
            const x = deck.x + Math.cos(turn) * u - Math.sin(turn) * s * v;
            const z = deck.z + Math.sin(turn) * u + Math.cos(turn) * s * v;
            closed = canvas.blocked[canvas.indexAt(x, z)] !== 0;
          }
          if (!closed) gaps.push(`${u.toFixed(2)} ${s}`);
        }
      expect(gaps, `(${deck.x}, ${deck.z})`).toEqual([]);
    }
  });

  it('are entered straight from the way that leads to them: both ends of a bridge, the landing of a pier', () => {
    const { canvas } = generated;
    for (const deck of props.filter(isTurnedDeck)) {
      const turn = ((deck.rotationDeg ?? 0) * Math.PI) / 180;
      const bridge = deck.model === 'bridge';
      const half = (bridge ? (deck.width ?? 0) : (deck.depth ?? 0)) / 2;
      const openEnds = [-1, 1].filter((side) =>
        [-0.5, 0, 0.5].every((across) => {
          for (let out = -0.5; out <= 3; out += 0.25) {
            const along = side * (half + out);
            const [u, v] = bridge ? [along, across] : [across, along];
            const x = deck.x + Math.cos(turn) * u - Math.sin(turn) * v;
            const z = deck.z + Math.sin(turn) * u + Math.cos(turn) * v;
            if (canvas.blocked[canvas.indexAt(x, z)] !== 0) return false;
          }
          return true;
        }),
      );
      expect(openEnds.length, `${deck.model} (${deck.x}, ${deck.z})`).toBe(bridge ? 2 : 1);
    }
  });
});

describe('fences, walls and palisades', () => {
  const LINES = new Set([
    'fence',
    'palisade',
    'fortress_wall',
    'ruin_wall',
    'wall',
    'town_wall',
    'hedge',
  ]);

  it('are closed along their whole drawn line', () => {
    const { canvas } = generated;
    const gaps: string[] = [];
    let pieces = 0;
    for (const prop of props) {
      if (!LINES.has(prop.model)) continue;
      pieces++;
      const half = (prop.width ?? 0) / 2 - 0.25;
      const turn = ((prop.rotationDeg ?? 0) * Math.PI) / 180;
      for (let u = -half; u <= half; u += 0.25) {
        const [x, z] = [prop.x + Math.cos(turn) * u, prop.z + Math.sin(turn) * u];
        // Closed at the line or within a cell of it: a thin turned line passes between cell centres.
        let closed = false;
        canvas.forCircle(x, z, 0.4, (index) => {
          closed ||= canvas.blocked[index] !== 0;
        });
        if (!closed) gaps.push(`${prop.model} at ${x.toFixed(1)},${z.toFixed(1)}`);
      }
    }
    expect(pieces).toBeGreaterThan(80);
    expect(gaps.slice(0, 12)).toEqual([]);
  });

  it('close nothing more than a step beside the palisade of the camp', () => {
    const { canvas } = generated;
    for (const prop of props.filter(({ model }) => model === 'palisade')) {
      let beside = 0;
      canvas.forRect(around(prop, 1), (index, x, z) => {
        const { u, v } = inPropFrame(prop, x, z);
        if (Math.abs(u) > (prop.width ?? 0) / 2 - 1 || Math.abs(v) < 0.8 || Math.abs(v) > 1.6)
          return;
        if (canvas.blocked[index]) beside++;
      });
      expect(beside, `(${prop.x}, ${prop.z})`).toBeLessThanOrEqual(8);
    }
  });
});
