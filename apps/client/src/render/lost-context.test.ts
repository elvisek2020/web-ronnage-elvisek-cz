import { expect, it, vi } from 'vitest';
import { watchContext } from './lost-context';

function setup(unseen = false) {
  const canvas = new EventTarget();
  const returned = vi.fn();
  const said: boolean[] = [];
  const context = watchContext(canvas, returned, () => unseen);
  context.listen((lost) => void said.push(lost));
  const fire = (type: string) => {
    const event = new Event(type, { cancelable: true });
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { context, returned, said, fire };
}

it('asks for the picture back, measures again and says it only after a frame', () => {
  const { context, returned, said, fire } = setup();
  context.drawn();
  expect(said).toEqual([]);
  expect(fire('webglcontextlost')).toBe(true);
  expect([context.lost, context.count, said]).toEqual([true, 1, [true]]);
  fire('webglcontextrestored');
  expect(returned).toHaveBeenCalledTimes(1);
  expect([context.lost, said]).toEqual([false, [true]]);
  context.drawn();
  context.drawn();
  expect(said).toEqual([true, false]);
});

it('counts a second loss before the first frame, the veil simply stays', () => {
  const { context, said, fire } = setup();
  fire('webglcontextlost');
  fire('webglcontextrestored');
  fire('webglcontextlost');
  expect([context.lost, context.count, said]).toEqual([true, 2, [true]]);
  fire('webglcontextrestored');
  context.drawn();
  expect(said).toEqual([true, false]);
});

it('needs no frame where nobody sees the world: in the lobby, or behind the loading screen', () => {
  const { context, returned, said, fire } = setup(true);
  fire('webglcontextlost');
  fire('webglcontextrestored');
  expect(returned).toHaveBeenCalledTimes(1);
  expect([context.lost, said]).toEqual([false, [true, false]]);
  context.drawn();
  expect(said).toEqual([true, false]);
});

it('hears nothing after the end: the renderer gives its context back by itself then', () => {
  const { context, said, fire } = setup();
  context.dispose();
  fire('webglcontextlost');
  expect([context.count, said]).toEqual([0, []]);
});
