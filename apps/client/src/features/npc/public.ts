/** People, dialogue and shops for the other features (M4.20). */
import type { InventoryRejectedMessage } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';
import type { DialogueExtension, NeededItems, TalkTabPart } from '../../npc/contracts';
import type { NpcGuestView } from '../../npc/npc-controller';
import type { QuestLogStore } from '../../quests/quest-store';
import type { KeyUse } from '../../ui/ledger';

type Stop = () => void;

/** The conversation for the other features. What listens returns how to stop. */
export interface NpcTalk {
  /**
   * Once per conversation, when its window is there: who speaks, and the text of the first node. Never for a talk that
   * was opened only for a guest window.
   */
  onGreeting(listener: (npcId: string, textKey: string) => void): Stop;
  /**
   * R2.2: that text can be read now: with `onGreeting`, or later, when the person had something to say about a quest first.
   * Whoever says it aloud listens here: heard are only words that are on the screen.
   */
  onGreetingRead(listener: (npcId: string, textKey: string) => void): Stop;
  /** It is over, whatever ended it, also one without a greeting; the shop and a guest window belong to it. */
  onEnd(listener: () => void): Stop;
  /** The nearest person within `NEAR_M` is another one now, null = nobody is. */
  onNear(listener: (npcId: string | null) => void): Stop;
  /** Like a click on the person: walks there first. `open` = straight to what the keeper has beside him, without a word. */
  talk(npcId: string, options?: { readonly open?: 'chest' }): void;
  /** Once, while the feature is created. */
  registerView(view: NpcViewPart): void;
  /** V3: a tab the feature draws itself, at the people it names. Once, while the feature is created. */
  registerTab(tab: TalkTabPart): void;
  /**
   * The server opened what the view shows for this person (`chest_open`): it stands in the place of the talk now. True
   * without a change when it does already. False = this talk was closed here meanwhile, or nobody registered the view: the
   * message is of no use.
   */
  showView(id: NpcViewPart['id'], npcId: string): boolean;
  /** The server could not open it (`chest_rejected`): the rows of the talk can be pressed again at once. */
  viewRefused(): void;
  /** The × of a guest window: the talk is over, the server hears of it. */
  close(): void;
}
export const NPC_TALK = serviceToken<NpcTalk>('npc.talk');

/**
 * M6.5: a window of another feature as a guest of the conversation, exactly like the shop. The npc feature keeps the place in
 * the HUD, the dimmed world, „only one large window“, `Esc`, the sounds, `F` (does nothing) and every end: `self`, death, another
 * room or window, a blow, leaving the world. The guest only draws, and tells its own messages.
 */
export interface NpcViewPart {
  readonly id: NpcGuestView;
  /**
   * Builds the window (`frame` of ui/ledger) for this person, puts it into `slot` and returns it. `takeFocus` false = the
   * player writes somewhere, the focus stays there.
   */
  mount(slot: HTMLElement, npcId: string, takeFocus: boolean): HTMLElement;
  /** It is out of the slot, for whatever reason: forget it, end a drag. Also after the own `dispose` when the world is left. */
  unmount(): void;
  /** Every key before the world gets it. `native` = the browser's (a letter in its search), `pass` = the world's, but for `F`. */
  key(event: KeyboardEvent): KeyUse;
  /** `Esc`: true = closed something inside (a search), false = the npc feature closes the whole talk. */
  escape(): boolean;
  /** Key `I`: the focus moves into its bag. */
  focusBag(): void;
}

/** The open shop for the bag and the keys of the character window. */
export interface OpenShop {
  /** A refused bag change belongs to the shop, which says it itself. */
  refused(message: InventoryRejectedMessage): boolean;
  /** The focus moves into the bag of the shop; false = there is no shop. */
  focusBag(): boolean;
}
export const OPEN_SHOP = serviceToken<OpenShop>('npc.open_shop');

/** What the quests bring into a conversation and a shop; asked for when a window opens. */
export interface QuestsInTalk {
  readonly extension: DialogueExtension;
  readonly needed: NeededItems;
  /** The own quest log for features without a talk: R2.3 tells its goals where an event runs, R2.4 asks what runs and is done, P3 tells it what the sea covers, H1 asks what is still open. */
  readonly store: Pick<
    QuestLogStore,
    | 'catalog'
    | 'openObjects'
    | 'setEventPlace'
    | 'subscribe'
    | 'who'
    | 'task'
    | 'isDone'
    | 'bagCount'
    | 'wantedMobs'
    | 'setSea'
    | 'lookAtSea'
  >;
}
export const QUESTS_IN_TALK = serviceToken<QuestsInTalk>('npc.quests');
