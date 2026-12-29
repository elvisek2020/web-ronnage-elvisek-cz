import { beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { bindTouchMode } from '../../input/touch-mode';
import type { TouchHooks } from '../../ui/touch/part';
import { touchFeature } from './feature';

const seen = vi.hoisted(() => [] as string[]);
vi.mock('../../ui/touch/action-grid', () => ({
  actionGrid: (): TouchHooks => {
    seen.push('made');
    return {
      otherIntent: (kind) => void seen.push(kind),
      dispose: () => void seen.push('gone'),
    };
  },
}));
// The first button of the own answer is in the trace `client-branches`.
vi.mock('../../ui/touch/skill-buttons', () => ({ skillButtons: (): TouchHooks => ({}) }));
// It has a test of its own and wants a whole world.
vi.mock('../../ui/touch/stick', () => ({ stick: (): TouchHooks => ({}) }));

// The other pieces have tests of their own and want a whole world.
vi.mock('../../ui/touch/stance-row', () => ({ stanceRow: (): TouchHooks => ({}) }));
vi.mock('../../ui/touch/wake-lock', () => ({ wakeLock: (): TouchHooks => ({}) }));
vi.mock('../../ui/touch/slow-offer', () => ({ slowOffer: (): TouchHooks => ({}) }));

// It listens to a real page.
vi.mock('../../ui/touch/wake-lock', () => ({ wakeLock: (): TouchHooks => ({}) }));

let finger: () => void = () => undefined;
/** A notebook with a touch screen: the mode comes with the first finger. */
const openPage = () =>
  bindTouchMode({
    touchPoints: 5,
    finePointer: true,
    search: '',
    root: { classList: { add: () => undefined } as unknown as DOMTokenList },
    window: {
      addEventListener: (type: string, listener: (event: object) => void) => {
        if (type === 'pointerdown') finger = () => listener({ pointerType: 'touch' });
      },
      removeEventListener: () => undefined,
    },
    gameKey: () => false,
    isTyping: () => false,
  });

beforeEach(() => {
  seen.length = 0;
  openPage();
});

it('makes its buttons only for fingers, also in the middle of a visit (M6.7)', () => {
  const part = touchFeature.create({} as WorldContext);
  part.otherIntent?.('walk');
  part.frame?.(1);
  expect(seen).toEqual([]);
  finger();
  part.otherIntent?.('stop');
  part.dispose?.();
  expect(seen).toEqual(['made', 'stop', 'gone']);
});

it('makes nothing for a visit that is over', () => {
  touchFeature.create({} as WorldContext).dispose?.();
  finger();
  expect(seen).toEqual([]);
});
