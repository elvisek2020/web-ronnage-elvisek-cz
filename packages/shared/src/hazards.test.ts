import { describe, expect, it } from 'vitest';
import { hazardBurn, hazardProbes } from './hazards';

describe('hazards (M4.18)', () => {
  it('burns a whole share of the maximum, at least one point', () => {
    expect(hazardBurn(1000, 0.07, 500)).toBe(35);
    expect(hazardBurn(10, 0.07, 500)).toBe(1);
    expect(hazardBurn(0, 0.07, 500)).toBe(0);
    expect(hazardBurn(Number.NaN, 0.07, 500)).toBe(0);
  });

  it('nobody dies of one crossing: standing kills only after 14 s', () => {
    const burn = hazardBurn(1000, 0.07, 500);
    expect(Math.ceil(1000 / burn) * 0.5).toBeGreaterThan(14);
  });

  it('looks at the whole way of a tick, but only at the end of a jump', () => {
    const at = (x: number) => ({ x, z: 0 });
    const run = [...hazardProbes(at(0), at(0.9), 4)];
    expect(run).toHaveLength(4);
    expect(run.at(-1)).toEqual(at(0.9));
    expect([...hazardProbes(at(0), at(0), 4)]).toEqual([at(0)]);
    expect([...hazardProbes(at(0), at(50), 4)]).toEqual([at(50)]);
  });
});
