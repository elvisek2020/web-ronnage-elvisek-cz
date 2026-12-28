import { expect, it } from 'vitest';
import { FX_HEAD } from './shared';

const f = Math.fround;
const fract = (v: number) => f(v - Math.floor(v));

/** `fxHash` as the graphics card counts it, in 32 bits, with the numbers of the shader itself. */
function hashOfShader(): (x: number, y: number) => number {
  const body = /float fxHash\( vec2 p \) \{(.*)\}/.exec(FX_HEAD)?.[1] ?? '';
  const parts =
    /^ (?:p = mod\( p, ([\d.]+) \); )?p = fract\( p \* vec2\( ([\d.]+), ([\d.]+) \) \); p \+= dot\( p, p \+ ([\d.]+) \); return fract\( p\.x \* p\.y \); $/.exec(
      body,
    );
  expect(parts, 'the hash is written in another way: this test has to follow').not.toBeNull();
  const [period = NaN, ax = NaN, ay = NaN, add = NaN] = parts!.slice(1).map(Number);
  const wrap = (v: number) => (period > 0 ? f(v - f(period * Math.floor(f(v / period)))) : f(v));
  return (x, y) => {
    const a = fract(f(wrap(x) * f(ax)));
    const b = fract(f(wrap(y) * f(ay)));
    const dot = f(f(a * f(a + f(add))) + f(b * f(b + f(add))));
    return fract(f(f(a + dot) * f(b + dot)));
  };
}

it('the noise still moves after a long evening in the world: time runs along its rows', () => {
  const hash = hashOfShader();
  /** How many of 64 rows one after another differ, for a flame that runs 3.6 rows a second. */
  const rows = (hours: number) => {
    const first = Math.floor(hours * 3600 * 3.6);
    return new Set(Array.from({ length: 64 }, (_, row) => hash(3, -first - row))).size;
  };
  for (const hours of [0, 1, 2.5, 4, 10, 24]) expect(rows(hours), `${hours} h`).toBeGreaterThan(40);
});
