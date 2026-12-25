/** People, dialogue and shops for the other features (M4.20). */
import type { InventoryRejectedMessage } from '@ronnage/protocol';
import { serviceToken } from '@ronnage/shared';
import type { DialogueExtension, NeededItems } from '../../npc/contracts';

type Stop = () => void;

/** The conversation as somebody beside it hears it (voices, a guide). Each returns how to stop listening. */
export interface NpcTalk {
  /** Once per conversation, when its window is there: who speaks, and the text of the first node. */
  onGreeting(listener: (npcId: string, textKey: string) => void): Stop;
  /** It is over, whatever ended it; the shop belongs to the conversation. */
  onEnd(listener: () => void): Stop;
  /** The nearest person within `NEAR_M` is another one now, null = nobody is. */
  onNear(listener: (npcId: string | null) => void): Stop;
}
export const NPC_TALK = serviceToken<NpcTalk>('npc.talk');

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
}
export const QUESTS_IN_TALK = serviceToken<QuestsInTalk>('npc.quests');
