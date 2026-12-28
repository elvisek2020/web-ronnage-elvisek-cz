import { afterEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { followIndoors, setRooms } from '../../render/atmosphere/indoors';
import { indoorsFeature } from './feature';
import type { Indoors } from './public';

afterEach(() => setRooms(null));

it('the sound hears of the door of a house, whoever watches of every door (H1)', () => {
  setRooms([
    { x: 0, z: 0, width: 5, depth: 5, y: 0, room: 'hall' },
    { x: 5, z: 0, width: 5, depth: 5, y: 0, room: 'kitchen' },
  ]);
  const setIndoors = vi.fn();
  const me: { id: number | null } = { id: 1 };
  let service: Indoors | null = null;
  const part = indoorsFeature.create({
    ...{ audio: { setIndoors }, me },
    provide: (_: unknown, given: Indoors) => (service = given),
  } as unknown as WorldContext);
  const rooms: (string | null)[] = [];
  const stop = service!.watch((room) => rooms.push(room));
  const walk = (x: number) => {
    followIndoors(x, 2, 0.1);
    part.frame?.(0);
  };
  for (const x of [-5, 2, 3, 7, 20, 2]) walk(x);
  expect(rooms).toEqual(['hall', 'kitchen', null, 'hall']);
  expect(setIndoors.mock.calls).toEqual([[true], [false], [true]]);
  expect(service!.room()).toBe('hall');
  // Whoever leaves the world leaves the room.
  me.id = null;
  walk(2);
  expect(rooms.at(-1)).toBeNull();
  stop();
  me.id = 1;
  walk(7);
  expect(rooms).toHaveLength(5);
});
