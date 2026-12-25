/**
 * M6 (docs/milestones/M6.md §12.3): the conversation of the own character as the client knows it,
 * one per world visit. The server owns it: this class remembers the last `npc_dialogue` and the open
 * shop, decides which of the two windows is on screen and sends the intents. No DOM, no timers.
 *
 * - `talk` asks for a conversation; until `npc_dialogue` the character may have to walk (`walkingTo`,
 *   the plate „Jdeš k: …“). Any other own intent, a path of another intent or a refusal ends it. A
 *   refused `npc_interact` leaves an open conversation with somebody else alone.
 * - Closing is immediate and tells the server (`npc_close`); answers still under way for that person
 *   are ignored until `npc_closed` arrives or the player talks again.
 * - Leaving the shop leaves the conversation (M4.16): there is no way back to the talk.
 * - A node is answered once; without an answer the rows work again after `CHOOSE_RETRY_MS`.
 */
import type {
  BuybackEntry,
  NpcClosedMessage,
  NpcDialogueMessage,
  NpcRejectedMessage,
  ShopBuybackListMessage,
  ShopOpenMessage,
} from '@ronnage/protocol';
import type { MoveIntentSource } from '../host/intents';
import type { MessageParams } from '../i18n/translator';
import type { InventorySend } from '../inventory/inventory-net';
import { isOlderSeq } from '../util/intents';
import type { NpcLayer } from './contracts';
import { heardKey } from './dialogue-model';

/** An unanswered choice blocks the rows this long (ms); the server drops messages over its rate. */
export const CHOOSE_RETRY_MS = 1_500;

/** Windows of other features in the place of the talk (M6.5, `NpcViewPart` of features/npc/public.ts). */
export type NpcGuestView = 'chest';
export type NpcView = 'none' | 'dialogue' | 'shop' | NpcGuestView;

/** The windows (`ui/npc`, `ui/shop`, a guest). */
export interface NpcWindows {
  showDialogue(dialogue: NpcDialogueMessage): void;
  /** `first`: the shop opens; else only its goods were renewed. */
  showShop(shop: ShopOpenMessage, first: boolean): void;
  setBuyback(entries: readonly BuybackEntry[]): void;
  /** M6.5: the window of another feature opens for this person. */
  showGuest(view: NpcGuestView, npcId: string): void;
  /** Hides whichever is there. */
  hide(): void;
}

export interface NpcControllerOptions {
  send: InventorySend;
  /** Sequence of the movement intents: talking may walk. */
  movement: MoveIntentSource;
  windows: NpcWindows;
  world: Pick<NpcLayer, 'setWalkingTo'> & { conversation(npcId: string | null): void };
  notice: (i18nKey: string, params?: MessageParams) => void;
  /** The view changed (exclusive windows, sounds, HUD buttons). */
  viewChanged: (view: NpcView, before: NpcView) => void;
  /** Once per conversation, after its window is there: the text of its first node. */
  began?: (npcId: string, textKey: string) => void;
  /** It is over, whatever ended it, also because somebody else talks now. */
  ended?: () => void;
  now?: () => number;
}

export class NpcController {
  view: NpcView = 'none';
  /** Questions asked in this visit („už víš“). */
  readonly heard = new Set<string>();
  private dialogue: NpcDialogueMessage | null = null;
  /** Who the conversation is with; without a dialogue when it began with a guest window (M6.5). */
  private partner: string | null = null;
  /** First text of the conversation: the merchant's line while nothing is picked. */
  private greetingKey: string | null = null;
  /** The last `npc_interact`; `walking` once the server sent its path. */
  private walk: { npcId: string; seq: number; walking: boolean } | null = null;
  /** Closed here, `npc_closed` not seen yet: its late answers do not open the window again. */
  private closing: string | null = null;
  private choseAtMs: number | null = null;
  private readonly now: () => number;

  constructor(private readonly options: NpcControllerOptions) {
    this.now = options.now ?? (() => performance.now());
  }

  /** The person of the open window. */
  get npcId(): string | null {
    return this.partner;
  }

  get walkingTo(): string | null {
    return this.walk?.walking === true ? this.walk.npcId : null;
  }

  get greeting(): string | null {
    return this.greetingKey;
  }

  // --- intents --------------------------------------------------------------------------------------

  /** Click, right click or `F` on a person; `open` = straight to the chest beside a keeper (M6.5). */
  talk(npcId: string, { open }: { readonly open?: 'chest' } = {}): void {
    const seq = this.options.movement.next();
    if (seq === null) return;
    if (!this.options.send('npc_interact', { npcId, seq, ...(open && { open }) })) return;
    this.options.movement.commit(seq);
    this.closing = null;
    this.setWalk({ npcId, seq, walking: false });
  }

  /** A row of the shown node; false = nothing was sent (gone, or the last choice is not answered yet). */
  choose(optionId: string): boolean {
    const { dialogue } = this;
    const option = dialogue?.options.find(({ id }) => id === optionId);
    if (this.view !== 'dialogue' || !dialogue || !option) return false;
    if (option.kind === 'end') {
      this.close();
      return true;
    }
    const now = this.now();
    if (this.choseAtMs !== null && now - this.choseAtMs < CHOOSE_RETRY_MS) return false;
    const { npcId, node } = dialogue;
    if (!this.options.send('npc_choose', { npcId, node, option: optionId })) return false;
    this.choseAtMs = now;
    if (option.kind === 'goto') this.heard.add(heardKey(npcId, optionId));
    return true;
  }

  /** `Esc`, ×, another window opens. */
  close(): void {
    const { npcId } = this;
    if (npcId === null) return;
    this.options.send('npc_close', {});
    this.closing = npcId;
    this.end();
  }

  /** The player did something else: the walk to a person is over. */
  otherIntent(): void {
    this.setWalk(null);
  }

  /**
   * A `path` of the server: its own `seq` = the character walks there, a newer one = it does not. An
   * older one was sent before the server read the click (an earlier click, a leg of a long walk).
   */
  path(seq: number): void {
    if (this.walk && !isOlderSeq(seq, this.walk.seq)) {
      this.setWalk(this.walk.seq === seq ? { ...this.walk, walking: true } : null);
    }
  }

  /** `self`, own death, a new room, leaving: the server has no conversation any more. */
  reset(): void {
    this.closing = null;
    this.setWalk(null);
    this.end();
  }

  // --- messages --------------------------------------------------------------------------------------

  onDialogue(message: NpcDialogueMessage): void {
    if (this.closing === message.npcId) return;
    const before = this.npcId;
    const other = before !== message.npcId;
    // Also the first words after a guest window that was opened without any.
    const first = other || this.greetingKey === null;
    if (this.walk?.npcId === message.npcId) this.setWalk(null);
    this.dialogue = message;
    this.partner = message.npcId;
    this.choseAtMs = null;
    if (first) this.greetingKey = message.textKey;
    this.setView('dialogue');
    this.options.windows.showDialogue(message);
    this.options.world.conversation(message.npcId);
    if (other && before !== null) this.options.ended?.();
    if (first) this.options.began?.(message.npcId, message.textKey);
  }

  onClosed(message: NpcClosedMessage): void {
    if (this.closing === message.npcId) this.closing = null;
    if (this.npcId !== message.npcId) return;
    this.end();
    if (message.reason === 'attacked') this.options.notice('ui.npc.interrupted');
    if (message.reason === 'walked_on') this.options.notice('ui.walkers.walked_on'); // M6.5
  }

  /** `say` false: the app has its own words (the hint with the sit key). */
  onRejected(message: NpcRejectedMessage, say = true): void {
    this.choseAtMs = null;
    const { walk } = this;
    const mine =
      message.seq === undefined ? message.npcId === walk?.npcId : message.seq === walk?.seq;
    if (mine) this.setWalk(null);
    if (say) this.options.notice(message.i18nKey);
  }

  onShopOpen(message: ShopOpenMessage): void {
    if (this.npcId !== message.npcId) return;
    const first = this.view !== 'shop';
    this.choseAtMs = null;
    this.setView('shop');
    this.options.windows.showShop(message, first);
  }

  onBuybackList(message: ShopBuybackListMessage): void {
    if (this.npcId === message.npcId) this.options.windows.setBuyback(message.entries);
  }

  /**
   * M6.5: the server opened what a guest window shows: by a row of the talk, or without a word (`talk` with `open`), then
   * nobody greets. Again for the same window = its content is new. False = this talk was closed here meanwhile.
   */
  showGuest(view: NpcGuestView, npcId: string): boolean {
    if (this.closing === npcId) return false;
    const before = this.npcId;
    if (this.view === view && before === npcId) return true;
    if (this.walk?.npcId === npcId) this.setWalk(null);
    if (before !== npcId) this.dialogue = this.greetingKey = null;
    this.partner = npcId;
    this.choseAtMs = null;
    this.setView(view);
    try {
      this.options.windows.showGuest(view, npcId);
    } catch (cause) {
      // Nobody may stand before a window that is not there.
      this.close();
      throw cause;
    }
    this.options.world.conversation(npcId);
    if (before !== null && before !== npcId) this.options.ended?.();
    return true;
  }

  /** M6.5: the server could not open what a row asked for: the rows answer again at once, as after `npc_rejected`. */
  guestRefused(): void {
    this.choseAtMs = null;
  }

  // --- inside ----------------------------------------------------------------------------------------

  private end(): void {
    this.dialogue = null;
    this.partner = null;
    this.greetingKey = null;
    this.choseAtMs = null;
    if (this.view === 'none') return;
    this.options.windows.hide();
    this.options.world.conversation(null);
    this.setView('none');
    this.options.ended?.();
  }

  private setView(view: NpcView): void {
    const before = this.view;
    if (view === before) return;
    this.view = view;
    this.options.viewChanged(view, before);
  }

  private setWalk(walk: { npcId: string; seq: number; walking: boolean } | null): void {
    const before = this.walkingTo;
    this.walk = walk;
    if (before !== this.walkingTo) this.options.world.setWalkingTo(this.walkingTo);
  }
}
