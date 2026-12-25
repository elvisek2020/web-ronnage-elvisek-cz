import { beforeEach, expect, it } from 'vitest';
import { byClass, find, installFakeDocument, type FakeElement } from '../ui/admin/test-dom';
import { CastPlate } from './cast-plate';

beforeEach(() => installFakeDocument());

function setup() {
  const plate = document.createElement('div');
  const cast = new CastPlate(plate);
  const bar = find(plate as unknown as FakeElement, byClass('cast-plate'));
  const fill = find(bar, byClass('cast-plate__fill'));
  let share = '';
  fill.style.setProperty = (_name: string, value: string) => void (share = value);
  return { cast, bar, share: () => share };
}
const casts = (casting: string, castMs = 2000, dead = false) => ({ casting, castMs, dead });

it('fills while somebody near casts, gold when it can be broken, and is gone with the cast', () => {
  const { bar, cast, share } = setup();
  cast.update(0, true);
  expect(bar.hidden).toBe(true);
  cast.set(casts('skill.ring'), true, 1000);
  cast.update(2000, true);
  expect([bar.hidden, bar.classList.contains('cast-plate--gold'), share()]).toEqual([
    false,
    true,
    '0.500',
  ]);
  // The state comes again with every step of the body: the cast goes on.
  cast.set(casts('skill.ring'), true, 2100);
  cast.update(2500, true);
  expect(share()).toBe('0.750');
  cast.update(2600, false);
  expect(bar.hidden).toBe(true);
  cast.update(2700, true);
  cast.set(casts(''), false, 2800);
  cast.update(2800, true);
  expect(bar.hidden).toBe(true);
  cast.set(casts('skill.stomp'), false, 3000);
  cast.update(3000, true);
  expect([bar.hidden, bar.classList.contains('cast-plate--gold')]).toEqual([false, false]);
});

it('hides by itself when the end was not heard, for an instant skill and for the dead', () => {
  const { bar, cast } = setup();
  const shown = (nowMs: number) => {
    cast.update(nowMs, true);
    return !bar.hidden;
  };
  cast.set(casts('skill.ring'), true, 0);
  expect([shown(2200), shown(2400)]).toEqual([true, false]);
  cast.set(casts('skill.now', 0), false, 3000);
  expect(shown(3000)).toBe(false);
  cast.set(casts('skill.ring', 2000, true), true, 4000);
  expect(shown(4100)).toBe(false);
});
