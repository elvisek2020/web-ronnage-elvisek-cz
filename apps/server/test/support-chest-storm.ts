/**
 * M6.5: a bad evening at the chests over real connections, for the memory (zone-room-chest.test.ts) and for PostgreSQL
 * (zone-room-chest.db.test.ts). Players of one account and a stranger move things at once, send rubbish, lose their connection behind
 * a move, come back at once or take themselves over, while the database is slow, loses answers and sometimes cannot be read.
 *
 * `Picture` is what an honest page would show: it knows ONLY the messages. Whatever happened, after one quiet opening it has to be
 * exactly what is stored.
 */
import type {
  ChestDeltaMessage,
  ChestOpenMessage,
  InventoryDeltaMessage,
  InventoryItemView,
  InventoryMessage,
} from '@ronnage/protocol';
import type { ChestKind } from '@ronnage/shared';
import { expect } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import type { InventoryRepository } from '../src/inventory/types';
import { joinAs, type Player, type RoomHarness } from './support-room';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** mulberry32: the same evening for the same seed (as far as the network lets it). */
function dice(seed: number) {
  let a = seed;
  const float = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(float() * list.length)] as T;
  return { float, pick, maybe: (share: number) => float() < share };
}

/** A repository with bad days; `calm` ends them. */
export class BadDays {
  calm = true;
  readonly met = { lost: 0, thrown: 0, unread: 0 };
  private readonly dice = dice(99);

  over(stored: InventoryRepository): InventoryRepository {
    const slow = () => sleep(this.calm ? 0 : this.dice.float() * 120);
    return {
      ...stored,
      apply: async (input) => {
        await slow();
        const luck = this.calm || !input.reason.startsWith('chest_') ? 1 : this.dice.float();
        if (luck < 0.05) {
          this.met.thrown += 1;
          throw new Error('storm: no connection');
        }
        const result = await stored.apply(input);
        if (luck > 0.15) return result;
        this.met.lost += 1;
        return { ok: false, reason: 'db_error' };
      },
      openChests: async (characterId) => {
        await slow();
        if (!this.calm && this.dice.maybe(0.08)) {
          this.met.unread += 1;
          throw new Error('storm: cannot be read');
        }
        return stored.openChests(characterId);
      },
    };
  }
}

interface Side {
  revision: number;
  currency: number;
  items: Map<string, InventoryItemView>;
}
const sideOf = (full: {
  revision: number;
  currency: number;
  items: InventoryItemView[];
}): Side => ({
  revision: full.revision,
  currency: full.currency,
  items: new Map(full.items.map((item) => [item.slot, item])),
});

/** What the page of one connection shows, from its messages alone. */
export class Picture {
  bag: Side | null = null;
  chests: Record<ChestKind, Side> | null = null;
  /** A change that does not follow the known one; every one has to be healed by a full message. */
  gaps = 0;
  private read = 0;

  constructor(private readonly player: Player) {}

  update(): this {
    const { messages } = this.player.log;
    for (; this.read < messages.length; this.read++) {
      const { type, payload } = messages[this.read]!;
      if (type === 'inventory') this.bag = sideOf(payload as InventoryMessage);
      else if (type === 'inventory_delta') this.apply(this.bag, payload as InventoryDeltaMessage);
      else if (type === 'npc_closed') this.chests = null;
      else if (type === 'chest_open') {
        const { own, shared } = payload as ChestOpenMessage;
        const [old, now] = [this.chests, { own: sideOf(own), shared: sideOf(shared) }];
        if (old) {
          for (const kind of ['own', 'shared'] as const) {
            expect(now[kind].revision, 'back in time').toBeGreaterThanOrEqual(old[kind].revision);
          }
        }
        this.chests = now;
      } else if (type === 'chest_delta') {
        const delta = payload as ChestDeltaMessage;
        expect(this.chests, 'a change of chests nobody opened').not.toBeNull();
        this.apply(this.chests![delta.chest], delta);
      }
    }
    return this;
  }

  private apply(
    side: Side | null,
    delta: Pick<InventoryDeltaMessage, 'revision' | 'upserted' | 'removed' | 'currency'>,
  ): void {
    if (!side || delta.revision !== side.revision + 1) {
      this.gaps += 1;
      return;
    }
    for (const slot of delta.removed) side.items.delete(slot);
    for (const item of delta.upserted) side.items.set(item.slot, item);
    side.revision = delta.revision;
    side.currency = delta.currency ?? side.currency;
  }
}

/** The same shape for what is stored and for what is shown. */
const shown = ({ revision, currency, items }: Side) => ({
  revision,
  currency,
  items: [...items.values()].sort((a, b) => (a.slot < b.slot ? -1 : 1)),
});

export interface StormOptions {
  readonly harness: RoomHarness;
  readonly npcId: string;
  readonly bad: BadDays;
  readonly players: readonly CharacterRecord[];
  /** The undisturbed repository. */
  readonly stored: Pick<InventoryRepository, 'openChests'>;
  readonly lives: number;
  readonly seed: number;
}

export interface StormReport {
  moved: number;
  refused: Record<string, number>;
  gaps: number;
}

export async function chestStorm(options: StormOptions): Promise<StormReport> {
  const { harness, npcId, bad, players, stored, lives, seed } = options;
  const report: StormReport = { moved: 0, refused: {}, gaps: 0 };
  /** Every id anybody has seen, for whoever wants what is not his. */
  const ids = new Set<string>(['00000000-0000-4000-8000-0000000000ff']);

  async function enter(character: CharacterRecord): Promise<{ player: Player; page: Picture }> {
    const player = await joinAs(harness, character);
    const page = new Picture(player);
    await player.log.next('inventory', 1, 10_000);
    return { player, page };
  }

  function message(page: Picture, { pick, maybe, float }: ReturnType<typeof dice>) {
    const chest = pick(['own', 'shared'] as const);
    const put = maybe(0.55);
    const from = put ? page.bag : (page.chests?.[chest] ?? null);
    const things = [...(from?.items.values() ?? [])];
    for (const { instanceId } of things) ids.add(instanceId);
    if (maybe(0.08)) return ['chest_sort', { npcId, chest }] as const;
    if (maybe(0.1)) {
      const lying = [...(page.chests?.[chest].items.keys() ?? []), 'chest:7'];
      const to = `chest:${Math.floor(float() * 6)}`;
      return ['chest_move', { npcId, chest, from: pick(lying), to }] as const;
    }
    const lines = Array.from({ length: pick([1, 1, 2, 5]) }, () => {
      const thing = maybe(0.95) && things.length > 0 ? pick(things) : null;
      return {
        instanceId: thing?.instanceId ?? pick([...ids]),
        qty: maybe(0.06) ? pick([9_999, 0, -5]) : maybe(0.5) ? (thing?.qty ?? 1) : 1,
        ...(maybe(0.15) && { to: `${put ? 'chest' : 'bag'}:${Math.floor(float() * 8)}` }),
      };
    });
    const gold = maybe(0.25) && { gold: pick([1, 1, 2, 3, 5, 1e9, -4]) };
    return [put ? 'chest_put' : 'chest_take', { npcId, chest, lines, ...gold }] as const;
  }

  async function evening(character: CharacterRecord, n: number): Promise<void> {
    const luck = dice(seed * 100 + n);
    let old: Player | null = null;
    for (let life = 0; life < lives; life++) {
      const { player, page } = await enter(character);
      let seq = 1;
      const open = () => player.room.send('npc_interact', { npcId, seq: seq++, open: 'chest' });
      open();
      await sleep(200 + luck.float() * 200);
      // Six changes in a row are the budget of a connection.
      for (let i = 0; i < 6; i++) {
        page.update();
        const [type, payload] = message(page, luck);
        player.room.send(type, payload);
        if (luck.maybe(0.06)) player.room.send('npc_close', {});
        if (luck.maybe(0.1) || page.chests === null) open();
        await sleep(luck.pick([20, 110, 230, 230, 340, 340]));
      }
      page.update();
      report.gaps += page.gaps;
      report.moved += player.log
        .all<ChestDeltaMessage>('chest_delta')
        .filter(({ mine }) => mine).length;
      for (const { reason } of player.log.all<{ reason: string }>('chest_rejected')) {
        report.refused[reason] = (report.refused[reason] ?? 0) + 1;
      }
      if (old) await old.room.leave(true).catch(() => undefined);
      old = null;
      const end = luck.float();
      // Leaves in the middle of a move, or is taken over by its own next page.
      if (end < 0.6) await player.room.leave(true);
      else old = player;
      await sleep(luck.pick([0, 0, 60, 300]));
    }
    if (old) await old.room.leave(true).catch(() => undefined);
  }

  bad.calm = false;
  await Promise.all(players.map((character, n) => evening(character, n)));
  bad.calm = true;
  await sleep(400);

  // One quiet opening, and the page shows what is stored: for all of them at the same time.
  const pages = await Promise.all(players.map(enter));
  for (const { player } of pages) {
    player.room.send('npc_interact', { npcId, seq: 1, open: 'chest' });
    await player.log.next('chest_open', 1, 10_000);
  }
  for (const [n, { id }] of players.entries()) {
    const { bag, own, shared } = (await stored.openChests(id))!;
    const page = pages[n]!.page.update();
    expect(shown(page.bag!), `bag ${n}`).toEqual(shown(sideOf(bag)));
    expect(shown(page.chests!.own), `own ${n}`).toEqual(shown(sideOf(own)));
    expect(shown(page.chests!.shared), `shared ${n}`).toEqual(shown(sideOf(shared)));
    expect(page.gaps).toBe(0);
  }
  await Promise.all(pages.map(({ player }) => player.room.leave(true)));
  return report;
}
