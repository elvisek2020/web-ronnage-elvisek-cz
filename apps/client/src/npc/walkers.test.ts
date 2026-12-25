/** M6.5: where the people who walk are shown: one place for everybody, no jump before somebody's eyes. */
import type { NpcGuideWalk, WalkPlan } from '@ronnage/content-schema';
import { walkerPoseAt } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { easedTime, WalkerStore, type WalkerPlace } from './walkers';

const CARTER = 'npc.carter';
/** 60 m to the east in 40 s (1.5 m/s) at 0:10, back at 1:40; then home. */
const PLAN: WalkPlan = {
  cycle_ms: 600_000,
  min_stay_ms: 10_000,
  stops: [
    { id: 'west', x: 0, z: 0, heading: 0 },
    { id: 'east', x: 60, z: 0, heading: Math.PI },
  ],
  legs: [
    {
      ...{ depart_ms: 10_000, arrive_ms: 50_000, from: 'west', to: 'east' },
      path: [
        [0, 0],
        [60, 0],
      ],
    },
    {
      ...{ depart_ms: 100_000, arrive_ms: 140_000, from: 'east', to: 'west' },
      path: [
        [60, 0],
        [0, 0],
      ],
    },
  ],
};
const WALK: NpcGuideWalk = {
  plan: PLAN,
  nameKey: 'route.carter',
  stopKeys: { west: 'area.west', east: 'area.east' },
  companion: { kind: 'animal', model: 'donkey', behindM: 2.2 },
};
const DAY = 1_000 * PLAN.cycle_ms;

/** A page that draws every 20 ms. */
class Page {
  now: number;
  readonly store: WalkerStore;

  constructor(startS: number, walk: NpcGuideWalk = WALK) {
    this.now = DAY + startS * 1000;
    this.store = new WalkerStore([[CARTER, walk]], () => this.now);
    this.store.applyAll({ worldMs: this.now, list: [] });
    this.at();
  }

  at(): WalkerPlace {
    return this.store.placeOf(CARTER)!;
  }

  /** The state of the server, told `lateS` after it came to be. */
  state(delayMs: number, heldAtMs: number | null, worldMs = this.now) {
    this.store.apply({ worldMs, npcId: CARTER, delayMs, heldAtMs });
  }

  /** Runs `seconds`; the longest step and turn of the companion on the way. */
  run(seconds: number, seen: (place: WalkerPlace) => void = () => {}): number {
    let longest = 0;
    let last = this.at();
    for (let i = 0; i < seconds * 50; i++) {
      this.now += 20;
      const place = this.at();
      longest = Math.max(longest, Math.hypot(place.x - last.x, place.z - last.z));
      last = place;
      seen(place);
    }
    return longest;
  }
}
const STEP = 1.5 * 0.02;

describe('places of people who walk', () => {
  it('follow from the time alone: at a stop, on the road, and who does not walk', () => {
    const page = new Page(5);
    expect(page.at()).toEqual({ x: 0, z: 0, heading: 0, moving: false, to: null });
    expect(page.store.placeOf('npc.smith')).toBeNull();
    expect(page.store.companionOf('npc.smith')).toBeNull();
    page.run(25);
    expect(page.at()).toMatchObject({ moving: true, to: 'east' });
    expect(page.at().x).toBeCloseTo(30, 1);
    page.run(25);
    expect(page.at()).toMatchObject({ x: 60, moving: false, to: null });
  });

  it('are right at once for whoever comes late or wakes a sleeping tab', () => {
    const page = new Page(30);
    expect(page.at().x).toBeCloseTo(30, 1);
    page.now += 80_000;
    expect(page.at().x).toBeCloseTo(60 - 15, 1);
    expect(page.store.companionOf(CARTER)!.x).toBeCloseTo(60 - 15 + 2.2, 1);
  });

  it('are right at once also after a short sleep, when the news came meanwhile', () => {
    const page = new Page(30);
    page.now += 2_000;
    page.state(3_000, null);
    expect(page.at().x).toBeCloseTo((32 - 3 - 10) * 1.5, 6);
  });

  it('a hold told a second late: a few steps back to where the server has her, never a jump', () => {
    const page = new Page(30);
    const held = page.now - 1_000;
    const headings = new Set<number>();
    page.state(0, held);
    const longest = page.run(1.5, ({ heading, moving }) => {
      if (moving) headings.add(Math.round((heading * 180) / Math.PI));
    });
    expect(longest).toBeLessThanOrEqual(STEP + 1e-6);
    expect(page.at().x).toBeCloseTo(walkerPoseAt(PLAN, { delayMs: 0, heldAtMs: held }, 0).x, 6);
    // She turned round for it and looks along the road again.
    expect([...headings]).toEqual([-90]);
    expect(page.at()).toMatchObject({ moving: false, to: 'east' });
    expect(page.at().heading).toBeCloseTo(Math.PI / 2);
  });

  it('a hold that is only a ping late is a step backwards, without turning round', () => {
    const page = new Page(30);
    page.state(0, page.now - 150);
    const headings: number[] = [];
    page.run(0.5, ({ heading }) => headings.push(heading));
    for (const heading of headings) expect(heading).toBeCloseTo(Math.PI / 2);
    expect(page.at().moving).toBe(false);
  });

  it('goes on from the same spot after a hold and catches up what the news were late', () => {
    const page = new Page(30);
    page.state(0, page.now);
    page.run(20);
    const { x } = page.at();
    // Let go a second ago.
    page.state(19_000, null);
    expect(page.at().x).toBeCloseTo(x, 1);
    expect(page.run(6)).toBeLessThanOrEqual(STEP * 1.25 + 1e-6);
    expect(page.at().x).toBeCloseTo(
      walkerPoseAt(PLAN, { delayMs: 19_000, heldAtMs: null }, page.now).x,
      3,
    );
  });

  it('the lateness caught up at a stop moves nobody', () => {
    const page = new Page(60);
    page.state(8_000, null);
    page.run(1);
    page.state(0, null);
    expect(page.run(2)).toBe(0);
  });

  it('is put on time without a walk through half of the zone', () => {
    const page = new Page(30);
    page.state(15_000, null);
    page.run(0.02);
    expect(page.at().x).toBeCloseTo(7.5, 1);
  });

  it('ignores an older `walker_state`; `walkers` counts always and as a whole', () => {
    const page = new Page(30);
    page.state(0, page.now, page.now);
    page.state(0, null, page.now - 1);
    page.run(5);
    expect(page.at().moving).toBe(false);
    // The clock of the server went back: an older time, and nobody is held.
    page.store.applyAll({ worldMs: page.now - 60_000, list: [] });
    page.run(1);
    expect(page.at().moving).toBe(true);
    // From then on its new time counts.
    page.state(0, page.now, page.now - 58_000);
    page.run(1);
    expect(page.at().moving).toBe(false);
    page.store.applyAll({
      worldMs: page.now - 50_000,
      list: [{ npcId: CARTER, delayMs: 0, heldAtMs: page.now }],
    });
    page.run(2);
    expect(page.at().moving).toBe(false);
    page.store.apply({ worldMs: page.now, npcId: 'npc.nobody', delayMs: 0, heldAtMs: null });
  });

  it('two browsers with other clocks, pings and frames show her at the same place', () => {
    // Offsets are already worked out (server-clock.test.ts); 60 ms of one and 5 ms of the other are left.
    const [slow, quick] = [new Page(28), new Page(28)];
    slow.now -= 60;
    quick.now -= 5;
    const server = { delayMs: 0, heldAtMs: null as number | null };
    let apart = 0;
    for (let i = 1; i <= 60 * 50; i++) {
      slow.now += 20;
      quick.now += 20;
      const world = DAY + 28_000 + i * 20;
      if (i === 500) Object.assign(server, { heldAtMs: world });
      if (i === 1000) Object.assign(server, { delayMs: 10_000, heldAtMs: null });
      // One hears of it after 200 ms, the other after 20 ms.
      if (i === 501 || i === 1001) quick.state(server.delayMs, server.heldAtMs, world);
      if (i === 510 || i === 1010) slow.state(server.delayMs, server.heldAtMs, world);
      const [a, b] = [slow.at(), quick.at()];
      apart = Math.max(apart, Math.hypot(a.x - b.x, a.z - b.z));
      if (i > 560 && i < 1000) expect(a).toEqual(b);
    }
    expect(apart).toBeLessThan(0.5);
  });
});

describe('who walks behind', () => {
  const distance = (page: Page) => {
    const [a, b] = [page.at(), page.store.companionOf(CARTER)!];
    return Math.hypot(a.x - b.x, a.z - b.z);
  };

  it('keeps its distance, stands while she stands and turns round at the end of the road', () => {
    const page = new Page(20);
    for (let i = 0; i < 100; i++) {
      page.run(0.1);
      expect(distance(page)).toBeCloseTo(2.2, 1);
    }
    expect(page.store.companionOf(CARTER)).toMatchObject({ moving: true });
    page.run(25);
    const there = { ...page.store.companionOf(CARTER)! };
    expect(there).toMatchObject({ moving: false });
    expect(there.x).toBeCloseTo(60 - 2.2, 1);
    page.run(44);
    expect(page.store.companionOf(CARTER)).toEqual(there);
    // 1:40: she comes past it, it follows once the rope is tight, looking where it goes.
    let longest = 0;
    let { x } = there;
    page.run(12, () => {
      const beast = page.store.companionOf(CARTER)!;
      longest = Math.max(longest, Math.abs(beast.x - x));
      ({ x } = beast);
      if (beast.moving) expect(Math.cos(beast.heading + Math.PI / 2)).toBeGreaterThan(0.5);
    });
    expect(longest).toBeLessThan(2.7 * 0.02);
    expect(distance(page)).toBeCloseTo(2.2, 1);
  });

  it('a second person turns at a stop as she does, an animal stays as it came', () => {
    const look = {
      ...{ outfit: 'ranger', color: '#6c7889', legs: null, wear: [], appearance: {} },
      ...{ weapon: null, offhand: null },
    };
    const soldiers = new Page(45, { ...WALK, companion: { kind: 'person', look, behindM: 2 } });
    soldiers.run(10);
    expect(Math.abs(soldiers.store.companionOf(CARTER)!.heading)).toBeCloseTo(Math.PI, 1);
    const beast = new Page(45);
    beast.run(10);
    expect(beast.store.companionOf(CARTER)!.heading).toBeCloseTo(Math.PI / 2, 1);
  });

  it('is nobody without one', () => {
    expect(new Page(20, { ...WALK, companion: null }).store.companionOf(CARTER)).toBeNull();
  });
});

describe('easedTime', () => {
  it('never goes back on its own and never overshoots', () => {
    expect(easedTime(1000, 1010, 20, false)).toBeCloseTo(1015);
    expect(easedTime(1000, 1500, 20, false)).toBeCloseTo(1025);
    expect(easedTime(1000, 1022, 20, false)).toBe(1022);
    expect(easedTime(1000, 1000, 20, true)).toBe(1000);
    expect(easedTime(1000, 500, 20, true)).toBe(980);
    expect(easedTime(1000, 1010, 20, true)).toBe(1010);
    expect(easedTime(1000, 90_000, 20, false)).toBe(90_000);
  });
});
