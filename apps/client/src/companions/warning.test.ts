import { beforeEach, expect, it } from 'vitest';
import { CompanionWarning } from './warning';

let warning: CompanionWarning;
beforeEach(() => void (warning = new CompanionWarning(700)));

const HERE = { x: 10, z: 10 };
/** Frames of 50 ms; when he called. */
const calls = (ms: number, frame: (atMs: number) => Parameters<CompanionWarning['step']>) => {
  const said: number[] = [];
  for (let at = 0; at <= ms; at += 50) if (warning.step(...frame(at))) said.push(at);
  return said;
};

it('once for a mark somebody stands in and does not leave', () => {
  expect(calls(3000, (at) => [7, HERE, false, at])).toEqual([700]);
  expect(calls(3000, (at) => [7, HERE, false, 5000 + at])).toEqual([]);
});

it('not to whoever is on the way out, and again to whoever stops in it', () => {
  const step = (at: number) => ({ x: 10 + Math.min(at, 1000) * 0.005, z: 10 });
  expect(calls(900, (at) => [7, step(at), false, at])).toEqual([]);
  expect(calls(2000, (at) => [7, step(1000), false, 1000 + at])).toEqual([700]);
});

it('every mark counts for itself; none, or nobody there, is no reason', () => {
  expect(calls(600, (at) => [7, HERE, false, at])).toEqual([]);
  expect(calls(600, (at) => [null, HERE, false, 650 + at])).toEqual([]);
  expect(calls(900, (at) => [8, HERE, false, 1300 + at])).toEqual([700]);
  expect(calls(900, (at) => [9, null, false, 3000 + at])).toEqual([]);
});

it('silent while the word stands over the bar: that mark is told', () => {
  expect(calls(800, (at) => [7, HERE, true, at])).toEqual([]);
  expect(calls(800, (at) => [7, HERE, false, 850 + at])).toEqual([]);
});
