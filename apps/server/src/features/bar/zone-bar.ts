/**
 * The action bars of the characters in the zone (M7, ADR 0032). The bar in memory changes only after it was stored;
 * changes of one character run one after another, so two quick drags never overwrite each other.
 *
 * R2.1 (docs/milestones/R2.md §4): skills learned after the first five come to a stored bar by themselves, once each, at the
 * join and at every new level. How many were offered is stored in the same transaction as the bar.
 */
import type { HotbarRejectReason, HotbarSetMessage } from '@ronnage/protocol';
import { type EntityId, knownSkillsOf, Player } from '@ronnage/sim';
import {
  DEFAULT_STORED_HOTBAR,
  type HotbarRepository,
  type StoredHotbar,
} from '../../characters/hotbars';
import { loggableError } from '../../logger';
import type { FeatureClient, RoomContext } from '../../rooms/host/room-host';
import {
  applyHotbarSet,
  defaultHotbar,
  type Hotbar,
  hotbarMessageOf,
  hotbarRejectedMessage,
  type OfferedBar,
  offeredOf,
  offerSkills,
  resolveHotbar,
} from './hotbar';

interface Bar {
  readonly characterId: string;
  readonly classId: string;
  slots: Hotbar;
  /** Skills of the class list this bar was offered; for a default bar those that lie on it. */
  offered: number;
  /** False = the default bar: nothing is written, it follows what the character knows. */
  stored: boolean;
  /** The rows could not be read: a default bar for the eye only. They are read before anything is written, at the latest with the next autosave. */
  unread: boolean;
  known: readonly string[];
  /** New skills could not be stored: again with the next autosave. */
  failed: boolean;
  /** The player has to be told with the next `ownerState`. */
  due: boolean;
}

export class ZoneBar {
  /** Read at the join, until the character spawns. */
  private readonly staged = new Map<string, StoredHotbar | null>();
  private readonly bars = new Map<EntityId, Bar>();
  /** Running changes by character id: they may outlive the entity. */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly room: Pick<
      RoomContext,
      'content' | 'sim' | 'metrics' | 'log' | 'sendToEntity'
    >,
    private readonly store: HotbarRepository,
  ) {}

  subscribe(): void {
    this.room.sim.bus.on('progression.leveled_up', ({ entity }) => {
      const bar = this.bars.get(entity);
      if (!bar) return;
      bar.known = this.knownBy(entity);
      this.offer(entity, bar);
    });
  }

  /** `stored` null = the load failed: the default bar, never a refused join. */
  stageJoin(characterId: string, stored: StoredHotbar | null): void {
    this.staged.set(characterId, stored);
  }

  spawned(characterId: string, entity: EntityId): void {
    const read = this.staged.get(characterId) ?? null;
    this.staged.delete(characterId);
    const classId = this.room.sim.world.get(entity, Player)?.classId ?? '';
    const known = this.knownBy(entity);
    const bar: Bar = {
      characterId,
      classId,
      ...this.contentsOf(read ?? DEFAULT_STORED_HOTBAR, classId, known),
      unread: read === null,
      known,
      failed: false,
      due: true,
    };
    this.bars.set(entity, bar);
    this.offer(entity, bar);
  }

  left(entity: EntityId): void {
    this.bars.delete(entity);
  }

  /** A new page or a connection that came back needs the whole bar again. */
  owe(entity: EntityId): void {
    const bar = this.bars.get(entity);
    if (bar) bar.due = true;
  }

  sendDue(entity: EntityId, client: FeatureClient): void {
    const bar = this.bars.get(entity);
    if (!bar?.due) return;
    bar.due = false;
    client.send('hotbar', hotbarMessageOf(bar.slots));
  }

  /** `hotbar_set` (ADR 0032 §4), checked against the bar as it is when its turn comes. */
  set(entity: EntityId, message: HotbarSetMessage): void {
    const bar = this.bars.get(entity);
    if (bar) this.queue(bar, () => this.runSet(entity, bar, message));
  }

  /** Autosave: rows that could not be read, new skills the database refused. */
  retry(): void {
    for (const [entity, bar] of this.bars) {
      if (bar.unread && !this.chains.has(bar.characterId))
        this.queue(bar, () => this.runRead(entity, bar));
      else if (bar.failed) this.offer(entity, bar);
    }
  }

  idle(characterId: string): Promise<void> {
    return this.chains.get(characterId) ?? Promise.resolve();
  }

  async settled(): Promise<void> {
    await Promise.all(this.chains.values());
  }

  private knownBy(entity: EntityId): string[] {
    const { sim, content } = this.room;
    return knownSkillsOf({ world: sim.world, content }, entity);
  }

  /** What the stored rows make of a bar. */
  private contentsOf(
    read: Readonly<StoredHotbar>,
    classId: string,
    known: readonly string[],
  ): Pick<Bar, 'slots' | 'offered' | 'stored'> {
    const { content } = this.room;
    const stored = read.rows.length > 0;
    const bar = {
      slots: resolveHotbar(read.rows, classId, content, known),
      offered: offeredOf(read, content),
      stored,
    };
    if (!stored) bar.offered = offerSkills(bar, classId, content, known).offered;
    return bar;
  }

  /** Reads the rows the join could not and shows them; a bar that stays `unread` could not be read again. */
  private async runRead(entity: EntityId, bar: Bar): Promise<void> {
    if (!bar.unread) return;
    const { characterId } = bar;
    let read: StoredHotbar;
    try {
      read = await this.store.load(characterId);
    } catch (err) {
      this.room.log.error(
        { err: loggableError(err), characterId },
        'the hotbar still cannot be read',
      );
      return;
    }
    Object.assign(bar, this.contentsOf(read, bar.classId, bar.known), { unread: false });
    if (this.bars.get(entity) === bar && !bar.due)
      this.room.sendToEntity(entity, 'hotbar', hotbarMessageOf(bar.slots));
    this.offer(entity, bar);
  }

  /** The bar as it should be with what the character knows now. */
  private grown(bar: Bar): OfferedBar {
    const { content } = this.room;
    const { classId, known, offered } = bar;
    const base = bar.stored ? bar : { slots: defaultHotbar(classId, content, known), offered };
    return offerSkills(base, classId, content, known);
  }

  /** Puts new skills on the bar, if there are any. */
  private offer(entity: EntityId, bar: Bar): void {
    if (this.grown(bar).offered !== bar.offered) this.queue(bar, () => this.runOffer(entity, bar));
  }

  private async runOffer(entity: EntityId, bar: Bar): Promise<void> {
    const { log, sendToEntity } = this.room;
    const { characterId } = bar;
    const next = this.grown(bar);
    if (next.offered === bar.offered) return;
    if (bar.stored) {
      try {
        await this.store.save(characterId, next.slots, next.offered);
        bar.failed = false;
      } catch (err) {
        bar.failed = true;
        log.error(
          { err: loggableError(err), characterId },
          'new skills were not put on the hotbar',
        );
        return;
      }
    }
    bar.slots = next.slots;
    bar.offered = next.offered;
    // A `hotbar` that is still due goes out with them.
    if (this.bars.get(entity) === bar && !bar.due) {
      sendToEntity(entity, 'hotbar', hotbarMessageOf(bar.slots));
    }
  }

  private queue({ characterId }: Bar, run: () => Promise<void>): void {
    const previous = this.chains.get(characterId) ?? Promise.resolve();
    const chain = previous.then(run).catch((err: unknown) => {
      this.room.log.error(
        { err: loggableError(err), characterId },
        'a change of the hotbar failed',
      );
    });
    this.chains.set(characterId, chain);
    void chain.then(() => {
      if (this.chains.get(characterId) === chain) this.chains.delete(characterId);
    });
  }

  /** Answers with the whole bar or a refusal; the bar stays as it was unless it was stored. */
  private async runSet(entity: EntityId, bar: Bar, message: HotbarSetMessage): Promise<void> {
    const { content, metrics, log } = this.room;
    const answer = (reason: 'ok' | HotbarRejectReason) => {
      metrics.hotbarSets.inc({ result: reason });
      if (this.bars.get(entity) !== bar) return;
      if (reason === 'ok') this.room.sendToEntity(entity, 'hotbar', hotbarMessageOf(bar.slots));
      else {
        const refusal = hotbarRejectedMessage(message.slot, reason);
        this.room.sendToEntity(entity, 'hotbar_rejected', refusal);
      }
    };
    // What the player sees is not what is stored: never write the one over the other.
    await this.runRead(entity, bar);
    if (bar.unread) return answer('unavailable');
    const result = applyHotbarSet(bar.slots, message, bar.classId, content);
    if (!result.ok) return answer(result.reason);
    try {
      await this.store.save(bar.characterId, result.slots, bar.offered);
    } catch (err) {
      log.error(
        { err: loggableError(err), characterId: bar.characterId, slot: message.slot },
        'saving the hotbar failed',
      );
      return answer('unavailable');
    }
    bar.slots = result.slots;
    bar.stored = true;
    answer('ok');
  }
}
