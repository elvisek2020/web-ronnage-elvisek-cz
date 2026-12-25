/**
 * M6.5 (docs/modules/client-chest.md): the moves of the open chests. One request at a time, like the trades (`shop/shop-net.ts`): it
 * ends with the own `chest_delta`, a `chest_rejected`, a `chest_open` that shows more than the chest it was asked on (a sort: any), or
 * after `CHEST_TIMEOUT_MS` without an answer (over the rate the server drops a message). What the player asks meanwhile waits in line, whole stacks going the same way as one batch: whoever
 * tidies up clicks twenty times in a row and the character may change its bag twice a second. A refusal empties the line, because
 * it was asked for on another picture; when the server says it reads the chests again, the next one waits for them. No DOM, timers injectable.
 */
import {
  CHEST_LIMITS,
  type ChestDeltaMessage,
  type ChestKind,
  type ChestMoveMessage,
  type ChestPutMessage,
  type ChestRejectedMessage,
} from '@ronnage/protocol';
import type { InventorySend } from '../inventory/inventory-net';
import type { MutationBudget } from '../inventory/mutation-budget';
import type { Text } from '../shop/shop-model';

export const CHEST_TIMEOUT_MS = 8_000;
/** Shortest gap between two moves (ms): below the rate of `chest_put` and `chest_take` (3/s). */
export const CHEST_SEND_GAP_MS = 350;
/** `chest_sort` goes once a second; the rest is for a network that brings two of them closer together. */
export const CHEST_SORT_GAP_MS = 1_250;
/** After `changed` and `failed` a `chest_open` is on its way; so long the next request waits for it at most. */
export const CHEST_REREAD_MS = 3_000;
/** So many batches wait at most. */
const MAX_WAITING = 6;
const NO_ANSWER: Text = { key: 'ui.chest.no_answer' };

export type ChestTransfer = { kind: 'put' | 'take' } & Pick<
  ChestPutMessage,
  'chest' | 'lines' | 'gold'
>;
export type ChestRequest =
  | ChestTransfer
  | ({ kind: 'move' } & Pick<ChestMoveMessage, 'chest' | 'from' | 'to' | 'qty'>)
  | { kind: 'sort'; chest: ChestKind };

/** What became of a request that waited: as it can go now, or why not (null = nobody needs to know). */
export type Checked = { request: ChestRequest } | { why: Text | null };

export interface ChestNetOptions {
  /** `chest_*` of the open window. */
  send: InventorySend;
  npcId: string;
  budget: MutationBudget;
  /** The bag waits for an answer of its own. */
  bagBusy: () => boolean;
  /** Revision of a chest in the picture. */
  revision: (chest: ChestKind) => number;
  /** Asked right before a request that had to wait is sent: does it still make sense? */
  check: (request: ChestRequest) => Checked;
  /** The line or the running request changed. */
  changed: () => void;
  /** The running request ended; `refused` null = it is done (also a sort with nothing to do). */
  settled: (request: ChestRequest, refused: Text | null) => void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

const isBatch = (request: ChestRequest): request is ChestTransfer =>
  (request.kind === 'put' || request.kind === 'take') &&
  request.gold === undefined &&
  request.lines.every(({ to }) => to === undefined);

export class ChestNet {
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;
  /** First = running (or waiting for its turn at the rates). */
  private line: ChestRequest[] = [];
  private sent = false;
  private timer: unknown = null;
  private lastSentMs = Number.NEGATIVE_INFINITY;
  private lastSortMs = Number.NEGATIVE_INFINITY;
  /** The picture the running request was asked on. */
  private sentRevision = 0;
  private rereadUntilMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: ChestNetOptions) {
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
    this.clearTimer =
      options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  }

  get busy(): boolean {
    return this.line.length > 0;
  }

  /** Is this thing on its way (or in the line)? */
  carries(instanceId: string): boolean {
    return this.line.some(
      (request) =>
        'lines' in request && request.lines.some((line) => line.instanceId === instanceId),
    );
  }

  /** False = the line is full, or this thing is on its way already. */
  ask(request: ChestRequest): boolean {
    if ('lines' in request && request.lines.some((line) => this.carries(line.instanceId))) {
      return false;
    }
    const last = this.line.at(-1);
    // The running one is gone already; only a waiting one can still grow.
    const grows = this.line.length > (this.sent ? 1 : 0) ? last : undefined;
    if (
      grows &&
      isBatch(request) &&
      isBatch(grows) &&
      grows.kind === request.kind &&
      grows.chest === request.chest &&
      grows.lines.length + request.lines.length <= CHEST_LIMITS.maxLines
    ) {
      grows.lines.push(...request.lines);
      this.options.changed();
      return true;
    }
    if (this.line.length > MAX_WAITING) return false;
    this.line.push('lines' in request ? { ...request, lines: [...request.lines] } : request);
    this.options.changed();
    if (this.line.length === 1) this.dispatch(false);
    return true;
  }

  onDelta({ mine }: ChestDeltaMessage): void {
    if (mine) this.end(null);
  }

  /**
   * The chests were read again (the picture has them already). It answers what runs when the chest went on since then; else somebody
   * else caused it, and the own answer is still to come.
   */
  onOpen(): void {
    this.rereadUntilMs = Number.NEGATIVE_INFINITY;
    const [request] = this.line;
    if (!request) return;
    if (!this.sent) this.dispatch(true);
    else if (request.kind === 'sort' || this.options.revision(request.chest) > this.sentRevision) {
      this.end(null);
    }
  }

  onRejected({ action, reason, i18nKey, params }: ChestRejectedMessage): void {
    if (reason === 'changed' || reason === 'failed') {
      this.rereadUntilMs = this.now() + CHEST_REREAD_MS;
    }
    if (this.line[0]?.kind === action) this.end({ key: i18nKey, ...(params && { params }) });
  }

  reset(): void {
    this.stopTimer();
    this.line = [];
    this.sent = false;
    this.rereadUntilMs = Number.NEGATIVE_INFINITY;
  }

  private end(refused: Text | null): void {
    const [request] = this.line;
    if (!request || !this.sent) return;
    this.stopTimer();
    this.sent = false;
    this.line = refused ? [] : this.line.slice(1);
    this.options.settled(request, refused);
    if (this.line.length > 0) this.dispatch(true);
  }

  /** Sends the first of the line as soon as the rates allow; `waited` = the picture may have changed since it was asked. */
  private dispatch(waited: boolean): void {
    const [request] = this.line;
    if (!request) return;
    const now = this.now();
    const wait = Math.max(
      this.options.budget.waitMs(now),
      this.lastSentMs + CHEST_SEND_GAP_MS - now,
      this.rereadUntilMs - now,
      request.kind === 'sort' ? this.lastSortMs + CHEST_SORT_GAP_MS - now : 0,
      this.options.bagBusy() ? CHEST_SEND_GAP_MS : 0,
    );
    if (wait > 0) {
      this.arm(wait, () => this.dispatch(true));
      return;
    }
    const checked = waited ? this.options.check(request) : { request };
    if ('why' in checked && checked.why === null) {
      this.line.shift();
      this.options.changed();
      this.dispatch(true);
      return;
    }
    this.sent = true;
    if ('why' in checked) {
      this.end(checked.why);
      return;
    }
    this.line[0] = checked.request;
    this.sentRevision = this.options.revision(checked.request.chest);
    if (!this.deliver(checked.request)) {
      this.end(NO_ANSWER);
      return;
    }
    this.options.budget.spend(now);
    this.lastSentMs = now;
    if (request.kind === 'sort') this.lastSortMs = now;
    this.arm(CHEST_TIMEOUT_MS, () => this.end(NO_ANSWER));
  }

  private deliver(request: ChestRequest): boolean {
    const { send, npcId } = this.options;
    const { chest } = request;
    switch (request.kind) {
      case 'put':
      case 'take': {
        const { kind, lines, gold } = request;
        const what = { npcId, chest, lines, ...(gold !== undefined && { gold }) };
        return kind === 'put' ? send('chest_put', what) : send('chest_take', what);
      }
      case 'move': {
        const { from, to, qty } = request;
        return send('chest_move', { npcId, chest, from, to, ...(qty !== undefined && { qty }) });
      }
      case 'sort':
        return send('chest_sort', { npcId, chest });
    }
  }

  private arm(ms: number, run: () => void): void {
    this.stopTimer();
    this.timer = this.setTimer(() => {
      this.timer = null;
      run();
    }, ms);
  }

  private stopTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }
}
