/** ADR 0062: names, bubble and legend of the characters on the atlas of staff. */
import { beforeEach, describe, expect, it } from 'vitest';
import { byClass, findAll, installFakeDocument, type FakeElement } from '../admin/test-dom';
import { BOT_COLOR, PLAYER_COLOR } from '../nav/palette';
import {
  AtlasCharacters,
  characterLine,
  charactersAt,
  characterStyle,
  placeNames,
  type PlacedCharacter,
} from './atlas-characters';
import { overlapOf, type LabelSide } from './atlas-label-layout';
import type { AtlasCharacter } from './types';

const t = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key);
const character = (id: number, over: Partial<AtlasCharacter> = {}): AtlasCharacter => ({
  id,
  name: `Postava ${id}`,
  level: 7,
  x: 0,
  z: 0,
  bot: false,
  dead: false,
  ring: false,
  ...over,
});
const placed = (id: number, sx: number, sy: number, over = {}): PlacedCharacter => ({
  character: character(id, over),
  sx,
  sy,
});

beforeEach(() => installFakeDocument());

it('players and bots have the known colours, bots are smaller', () => {
  expect(characterStyle(character(1))).toMatchObject({ shape: 'diamond', color: PLAYER_COLOR });
  expect(characterStyle(character(1)).small).toBeUndefined();
  expect(characterStyle(character(2, { bot: true, dead: true }))).toMatchObject({
    color: BOT_COLOR,
    small: true,
    faded: true,
  });
});

it('the bubble names a real player before the bots around it, and never a whole crowd', () => {
  const crowd = Array.from({ length: 9 }, (_, i) =>
    placed(10 + i, 100 + i / 10, 100, { bot: true }),
  );
  const here = charactersAt([...crowd, placed(1, 106, 100), placed(2, 140, 100)], 100, 100);
  expect(here.map(({ id }) => id)).toEqual([1, 10, 11, 12]);
  expect(charactersAt(crowd, 130, 100)).toEqual([]);
});

describe('names beside the marks', () => {
  const place = (
    players: PlacedCharacter[],
    sides = new Map<number, LabelSide>(),
    taken: { x: number; y: number; hw: number; hh: number }[] = [],
  ) =>
    placeNames(players, () => 60, {
      markPx: 6,
      taken,
      frame: { width: 400, height: 300 },
      sides,
    });

  it('stand on the right, at the edge of the map on the left, and never cover each other', () => {
    const [first] = place([placed(1, 100, 100)]);
    expect(first?.box.x).toBeGreaterThan(100);
    expect(place([placed(1, 390, 100)])[0]?.box.x).toBeLessThan(390);
    const names = place([placed(1, 100, 100), placed(2, 130, 104), placed(3, 104, 112)]);
    names.forEach(({ box }, i) => {
      for (const other of names.slice(i + 1))
        expect(overlapOf(box, other.box)).toBeLessThan(0.3 * 4 * box.hw * box.hh);
    });
  });

  it('are left out without room, and outside the frame', () => {
    const wall = [{ x: 100, y: 100, hw: 200, hh: 100 }];
    expect(place([placed(1, 100, 100)], undefined, wall)).toEqual([]);
    expect(place([placed(1, -20, 100)])).toEqual([]);
  });

  it('leave the names of places free while another side has room', () => {
    const put = (avoid: { x: number; y: number; hw: number; hh: number }[]) =>
      placeNames([placed(1, 200, 100)], () => 60, {
        markPx: 6,
        taken: [],
        avoid,
        frame: { width: 400, height: 300 },
        sides: new Map(),
      })[0]?.box.x;
    expect(put([{ x: 240, y: 100, hw: 30, hh: 8 }])).toBeLessThan(200);
    expect(put([{ x: 200, y: 100, hw: 200, hh: 100 }])).toBeGreaterThan(200);
  });

  it('keep their side while there is room', () => {
    const sides = new Map<number, LabelSide>();
    place([placed(1, 390, 100)], sides);
    expect(sides.get(1)).toBe('left');
    expect(place([placed(1, 200, 100)], sides)[0]?.box.x).toBeLessThan(200);
  });
});

it('a line has the name and the level, of a bot also the word', () => {
  const texts = (who: AtlasCharacter) => {
    const line = characterLine(t, who) as unknown as FakeElement;
    return findAll(line, byClass('world-atlas__tooltip-who'))[0]?.children.map(
      ({ textContent }) => textContent,
    );
  };
  expect(texts(character(1))).toEqual(['Postava 1', 'ui.staff_map.level {"level":7}']);
  expect(texts(character(2, { bot: true }))?.at(-1)).toBe('ui.staff_map.bot');
});

it('the legend is hidden until staff look, and its switch follows the setting', () => {
  let on = true;
  const characters = new AtlasCharacters(
    t,
    { get: () => on, set: (next) => void (on = next) },
    (x, z) => ({ sx: x, sy: z }),
  );
  expect(characters.legend.map(({ hidden }) => hidden)).toEqual([true, true, true]);
  characters.setShown(true);
  expect(characters.legend.map(({ hidden }) => hidden)).toEqual([false, false, false]);
  const root = characters.legend[2] as unknown as FakeElement;
  const box = findAll(root, (node) => node.tagName === 'INPUT')[0] as FakeElement;
  expect(box.checked).toBe(true);
  box.checked = false;
  box.dispatch('change');
  expect(on).toBe(false);
  box.checked = true;
  characters.set([character(1, { x: 5, z: 5 })]);
  expect(box.checked).toBe(false);
  expect(characters.at(5, 5)).toHaveLength(1);
  expect(characters.at(50, 5)).toEqual([]);
});
