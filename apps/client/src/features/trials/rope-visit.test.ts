import { expect, it } from 'vitest';
import { RopeVisit } from './rope-visit';

it('one tap from afar: he runs there and pulls once', () => {
  const visit = new RopeVisit(0.9);
  expect(visit.plan(6, 0)).toBe('walk');
  visit.walk(1);
  // Still running past the edge of its reach: the server may not have him there yet.
  expect([visit.arrived(2, 100), visit.arrived(0.7, 150)]).toEqual([false, false]);
  expect(visit.arrived(0.4, 200)).toBe(true);
  visit.sent(200);
  expect([visit.walkingTo, visit.arrived(0.1, 900)]).toEqual([null, false]);
  expect([visit.plan(0.4, 700), visit.plan(0.4, 801)]).toEqual(['wait', 'use']);
});

it('where the way ends a little beside it he pulls once he stands', () => {
  const visit = new RopeVisit(0.9);
  visit.walk(0);
  expect(visit.arrived(0.8, 1000)).toBe(false);
  expect(visit.arrived(0.7, 1050)).toBe(false);
  expect(visit.arrived(0.7, 1300)).toBe(true);
  visit.cancel();
  expect(visit.arrived(0.1, 1400)).toBe(false);
});
