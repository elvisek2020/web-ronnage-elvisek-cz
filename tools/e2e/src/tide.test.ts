/** The constants of the scenario `tide` (P1) against the content they were taken from, and its own small clock. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distance } from './movement';
import { offsetForEndOf, seaAt, TIDE_CONTENT, worldClockCommand } from './tide-scenario';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const zone = read('content/zones/greenhollow.yaml');
const part = (id: string) => zone.split(`- id: ${id}\n`)[1]!.split(/\n {2}- /)[0]!;

describe('tide scenario constants (P1)', () => {
  const { cenek, find, hata, home, out, phasesS, ride, square, start, stone } = TIDE_CONTENT;

  it('match both boats and the people of Brodec', () => {
    for (const { arrive, at, castMs, id } of [out, home]) {
      expect(part(id)).toContain('look: boat');
      expect(part(id)).toContain(`at: { x: ${at.x}, z: ${at.z} }`);
      expect(part(id)).toContain(`arrive: { x: ${arrive.x}, z: ${arrive.z} }`);
      expect(part(id)).toContain(`channel_s: ${castMs / 1000}`);
    }
    expect(distance(start, out.at)).toBeLessThan(12);
    for (const { id, x, z } of [hata, cenek])
      expect(zone).toContain(`{ npc: ${id}, x: ${x}, z: ${z},`);
    expect(read('content/npcs/ferrywoman_hata.yaml')).toContain(`shop: ${hata.shop}\n`);
    const [, x, z] = new RegExp(`- \\{ id: ${stone}, .*x: ([\\d.]+), z: ([\\d.]+) \\}`).exec(zone)!;
    // `balance.world.waystone_discover_radius_m` is 8.
    expect(distance(square, { x: Number(x), z: Number(z) })).toBeLessThan(8);
  });

  it('match the gully that carries home', () => {
    const line = /id: brodec\n\s*half_m: .*?line:\s*(\[\[.*?\]\])/s.exec(zone)![1]!;
    const points = [...line.matchAll(/\[([\d.]+), ([\d.]+)\]/g)].map((at) => ({
      x: Number(at[1]),
      z: Number(at[2]),
    }));
    expect(points).toContainEqual(ride.from);
    expect(points.at(-1)).toEqual(ride.end);
    const balance = read('content/balance.yaml');
    expect(balance).toContain(`carry_after_s: ${ride.afterMs / 1000}`);
    expect(balance).toContain(`ride_mps: ${ride.speedMps}`);
  });

  it('match the places of the find, the first one and the parts of the tide', () => {
    const finds = zone.split('\n  finds:\n')[1]!;
    expect(finds).toMatch(new RegExp(`^ {4}ids:\\n {6}- ${find.first}\\n`));
    const places = [...finds.matchAll(/- \{ x: ([\d.]+), z: ([\d.]+) \}/g)].map((at) => ({
      x: Number(at[1]),
      z: Number(at[2]),
    }));
    expect(places).toEqual(find.places);
    const { ebb, falling, flood, rising } = phasesS;
    expect(zone).toContain(
      `phases_s: { ebb: ${ebb}, rising: ${rising}, flood: ${flood}, falling: ${falling} }`,
    );
  });
});

describe('its clock', () => {
  it('knows the four parts, also long after the epoch', () => {
    const tide = 1_488_000;
    for (const base of [0, tide * 1_200_000])
      expect(
        [0, 749_999, 750_000, 900_000, 1_260_000, 1_487_999].map((ms) => seaAt(base + ms).phase),
      ).toEqual([...['ebb', 'ebb', 'rising', 'flood', 'falling', 'falling']]);
  });

  it('finds the offset that ends a part in so many seconds', () => {
    const now = Date.UTC(2026, 11, 26, 17, 1, 2);
    for (const phase of ['ebb', 'rising', 'flood', 'falling'] as const) {
      const offsetS = offsetForEndOf(phase, now, 45);
      expect(offsetS).toBeGreaterThanOrEqual(0);
      expect(offsetS).toBeLessThanOrEqual(1488);
      expect(seaAt(now + offsetS * 1000 + 44_000).phase).toBe(phase);
      expect(seaAt(now + offsetS * 1000 + 46_000).phase).not.toBe(phase);
    }
  });

  it('is asked for only with a command', () => {
    expect(worldClockCommand({})).toBeNull();
    expect(
      worldClockCommand({ RONNAGE_E2E_WORLD_CLOCK_CMD: 'docker compose up -d server' }),
    ).toEqual([...['docker', 'compose', 'up', '-d', 'server']]);
  });
});
