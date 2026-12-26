/**
 * M4.19: a scriptable `BotsDirector` for room tests: the test says which characters are wanted and how many;
 * nothing changes by itself.
 */
import type { BotsContent } from '@ronnage/content-schema';
import type { BotsPlan } from '@ronnage/protocol/bots-service';
import type { BotsAnchor, BotsDirector, BotsLifeWish, ZoneBotsView } from '../src/bots/types';

/** The part `bots` of a test bundle, with the steps of content/bots.yaml. */
export const TEST_BOTS: BotsContent = {
  timezone: 'Europe/Prague',
  roster: { seed: 'test' },
  // The server reads these three only, the rest is the service's.
  life: {
    defaults: { count: 15, hours: { from: 8, to: 23 } },
    prey: { below: 3, above: 1 },
    arrival_s: { min: 5, max: 15 },
  } as BotsContent['life'],
  load: {
    steps: [
      { place: 'none', bots: 0, time: 0.1 },
      { place: 'gathered', bots: 0.5, time: 0.2 },
      { place: 'gathered', bots: 1, time: 0.25 },
      { place: 'spread', bots: 1, time: 0.25 },
      { place: 'spread', bots: 0.5, time: 0.2 },
    ],
    settle_s: 25,
    gather_radius_m: 22,
    guard: { tick_p99_ms: 80, loop_p99_ms: 250, for_s: 10 },
  },
};

export class FakeBotsDirector implements BotsDirector {
  current: BotsPlan = { mode: 'off', count: 0 };
  /** Character ids by slot. */
  readonly roster: string[] = [];
  readonly calls: Array<[string, ...unknown[]]> = [];
  readonly views: ZoneBotsView[] = [];
  chosen: BotsAnchor | null = null;
  steps = 0;
  private readonly listeners = new Set<(change: 'plan' | 'report') => void>();

  /** Changes the plan like a decision of the real director. */
  want(plan: BotsPlan): void {
    this.current = plan;
    for (const listener of this.listeners) listener('plan');
  }

  start = () => Promise.resolve();
  stop = () => Promise.resolve();
  sync = () => ({ compatible: true, pollMs: 2000, plan: this.current });
  session: BotsDirector['session'] = () => Promise.resolve({ ok: false, error: 'not_wanted' });
  plan = () => this.current;
  slotOf(characterId: string): number | null {
    const slot = this.roster.indexOf(characterId);
    return slot < 0 ? null : slot;
  }
  isBot = (characterId: string) => this.slotOf(characterId) !== null;
  admits(characterId: string, present: number): boolean {
    const slot = this.slotOf(characterId);
    return slot !== null && slot < this.current.count && present < this.current.count;
  }
  /** Characters allowed to leave slowly. */
  readonly grace = new Set<string>();
  mayStay(characterId: string): boolean {
    const slot = this.slotOf(characterId);
    return this.grace.has(characterId) || (slot !== null && slot < this.current.count);
  }
  anchor = () => this.chosen;
  observe(view: ZoneBotsView): void {
    this.views.push(view);
  }
  stepped(): void {
    this.steps++;
  }
  subscribe(listener: (change: 'plan' | 'report') => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  status: BotsDirector['status'] = () => ({
    service: { state: 'ok', lastContactMs: 0, version: 'test' },
    life: { on: false, count: 0, hours: null, regions: [], remainingMs: null, awake: true },
    load: null,
    wanted: this.current.count,
    joining: 0,
    errors: [],
  });
  setLife(wish: BotsLifeWish, by: string) {
    this.calls.push(['setLife', wish, by]);
    return Promise.resolve({ ok: true } as const);
  }
  startLoad(input: { count: number; minutes: number }, anchor: BotsAnchor, by: string) {
    this.calls.push(['startLoad', input, anchor, by]);
    return Promise.resolve({ ok: true } as const);
  }
  halt(what: 'life' | 'load' | 'all', by: string) {
    this.calls.push(['halt', what, by]);
    return Promise.resolve({ ok: true } as const);
  }
  reset() {
    this.calls.push(['reset']);
    return Promise.resolve({ ok: true, count: this.roster.length } as const);
  }
  reports = () => Promise.resolve([]);
}
