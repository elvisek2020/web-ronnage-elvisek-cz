import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distance } from './movement';
import { WALKER_CONTENT, walkerPlace, type WalkerPlan } from './walkers';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../content/${path}`, import.meta.url)), 'utf8');
const { dayS, kveta, slavek, bread, shop } = WALKER_CONTENT;
const HOUR_MS = (dayS / 24) * 1000;
/** 25 December 2026, midnight of the game: a whole number of days since the epoch. */
const MIDNIGHT = Math.floor(Date.UTC(2026, 11, 25, 12) / (dayS * 1000)) * dayS * 1000;
const at = (plan: WalkerPlan, hour: number, entry = { delayMs: 0 }) =>
  walkerPlace(plan, MIDNIGHT + hour * HOUR_MS, entry);

describe('walkers of the scenario shop', () => {
  it('match the timetable, the day, the stones and the price of the content', () => {
    const zone = read('zones/greenhollow.yaml');
    for (const { npcId, speedMps, stops, departs } of [kveta, slavek] as WalkerPlan[]) {
      // Prettier breaks long rows: compared as one line.
      const row = zone
        .slice(zone.indexOf(`- npc: ${npcId}\n`))
        .split('\n  - ')[0]!
        .replace(/\s+/g, ' ');
      expect(row).toContain(`speed_mps: ${speedMps} `);
      for (const { id, x, z } of stops) expect(row).toContain(`{ id: ${id}, x: ${x}, z: ${z},`);
      const trips = [...row.matchAll(/\{ to: (\w+), departs: ([\d.]+)/g)];
      expect(trips.map(([, to, hour]) => [to, Number(hour)])).toEqual(
        departs.map((hour, i) => [stops[i % 2 === 0 ? 1 : 0].id, hour]),
      );
      for (const { x, z, waystone } of stops) {
        const [, sx, sz] = new RegExp(
          `id: ${waystone}, name_key: waystone\\.${waystone}\\.name, x: (\\d+), z: (\\d+)`,
        ).exec(zone)!;
        expect(distance({ x, z }, { x: Number(sx), z: Number(sz) }), waystone).toBeLessThan(40);
      }
    }
    expect(read('visuals/atmosphere.yaml')).toContain(`day_length_s: ${dayS}\ntime_offset_s: 0`);
    expect(read('balance.yaml')).toContain(`min_stay_s: ${WALKER_CONTENT.minStayS}\n`);
    expect(read('npcs/carter_kveta.yaml')).toContain(`shop: ${shop}\n`);
    expect(read('shops/kveta_bags.yaml')).toMatch(/price_factor: 1\.15\n[^]*item\.road_bread/);
    const price = Number(/^price: (\d+)/m.exec(read('items/road_bread.yaml'))![1]);
    expect(Math.ceil(price * 1.15 - 1e-9)).toBe(bread.price);
  });

  it('are where the timetable says, also over midnight, late and held', () => {
    expect(at(kveta, 3)).toMatchObject({ x: 84, z: 123, stop: 'lipovec' });
    expect(at(kveta, 23)).toMatchObject({ stop: 'lipovec', leftS: 7 * 120 });
    const noon = at(kveta, 12.1);
    expect(noon.stop).toBeNull();
    expect(noon.x).toBeGreaterThan(260);
    expect(noon.x).toBeLessThan(300);
    // The way back: from the hut in the east.
    expect(at(kveta, 8.6)).toMatchObject({ stop: null, near: { id: 'hut' } });
    expect(at(slavek, 23.5)).toMatchObject({ stop: 'sedlo', leftS: 60 });
    expect(at(slavek, 0.1)).toMatchObject({ stop: null, near: { id: 'sedlo' } });
    expect(at(kveta, 6.05, { delayMs: 0.1 * HOUR_MS })).toMatchObject({ stop: 'lipovec' });
    const held = { delayMs: 0, heldAtMs: MIDNIGHT + 12.1 * HOUR_MS };
    expect(walkerPlace(kveta, MIDNIGHT + 13 * HOUR_MS, held)).toEqual(noon);
  });

  // A click is heard from 40 m and the scenario goes to 28: a straight line was 38 m beside the road of the patrol.
  const bundle = fileURLToPath(
    new URL('../../../content/dist/content.bundle.json', import.meta.url),
  );
  it.skipIf(!existsSync(bundle))('are reckoned near their real road the whole day', () => {
    type Leg = { depart_ms: number; arrive_ms: number; path: [x: number, z: number][] };
    const { walks } = JSON.parse(readFileSync(bundle, 'utf8')) as {
      walks: Record<string, { legs: Leg[] }>;
    };
    for (const plan of [kveta, slavek] as WalkerPlan[]) {
      let farthest = 0;
      for (const { depart_ms, arrive_ms, path } of walks[plan.npcId]!.legs) {
        const points = path.map(([x, z]) => ({ x, z }));
        const metres = points.slice(1).map((point, i) => distance(points[i]!, point));
        const whole = metres.reduce((sum, m) => sum + m, 0);
        let gone = 0;
        points.forEach((point, i) => {
          gone += i === 0 ? 0 : metres[i - 1]!;
          const ms = depart_ms + ((arrive_ms - depart_ms) * gone) / whole;
          const place = walkerPlace(plan, MIDNIGHT + ms, { delayMs: 0 });
          farthest = Math.max(farthest, distance(place, point));
        });
      }
      expect(farthest, plan.npcId).toBeLessThan(15);
    }
  });
});
