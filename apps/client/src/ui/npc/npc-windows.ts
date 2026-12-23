/**
 * M6 (docs/milestones/M6.md §12, docs/modules/client-npc.md): everything a conversation needs in one
 * world visit: the controller, the trades and the two windows in the shared slot of the HUD
 * (`.hud__character-slot`). The app hands in the server's messages, asks what is open and tells it
 * about other intents of the player.
 *
 * A window exists only while it is on screen: a closed one costs nothing.
 */
import type { ItemCatalog, NpcGuide, NpcGuideEntry } from '@ronnage/content-schema';
import type { InventoryDeltaMessage, InventoryRejectedMessage } from '@ronnage/protocol';
import type { MessageParams, Translate } from '../../i18n/translator';
import { isTextEntry } from '../../input/escape-key';
import type { InventoryModel } from '../../inventory/inventory-model';
import type { InventoryNet, InventorySend, MoveIntentSource } from '../../inventory/inventory-net';
import type { MutationBudget } from '../../inventory/mutation-budget';
import {
  NO_DIALOGUE_EXTENSION,
  NO_NEEDED_ITEMS,
  type DialogueExtension,
  type NeededItems,
  type NpcLayer,
} from '../../npc/contracts';
import { NpcController, type NpcView } from '../../npc/npc-controller';
import type { ShopLayer } from '../../shop/shop-desk';
import type { Buyer } from '../../shop/shop-model';
import { ShopNet, type ShopOutcome } from '../../shop/shop-net';
import { bindWindowKeys, gradients, h, setVars, type KeyUse } from '../ledger';
import { createShopWindow, type ShopWindow } from '../shop';
import { createDialogueWindow, type DialogueWindow } from './dialogue-window';

export interface NpcWindowsOptions {
  t: Translate;
  /** Layer the windows stand in (`.hud__character-slot`). */
  slot: HTMLElement;
  guide: NpcGuide | null;
  catalog: ItemCatalog | null;
  model: InventoryModel;
  inventory: Pick<InventoryNet, 'equip' | 'busy'>;
  budget: MutationBudget;
  send: InventorySend;
  movement: MoveIntentSource;
  /** People in the world (`NpcWorld` of render/npc-world.ts, or a fake). */
  world: {
    readonly layer: Pick<NpcLayer, 'setWalkingTo' | 'gesture'>;
    conversation(npcId: string | null): void;
  };
  buyer: () => Buyer;
  notice: (i18nKey: string, params?: MessageParams) => void;
  sounds: { open(): void; close(): void; coins(): void };
  /** Another window came on screen (exclusive windows, view shift). */
  viewChanged: (view: NpcView) => void;
  /** The keys belong to the window (nothing modal lies above it). */
  keysEnabled: () => boolean;
  /** M4.16: this key is bound to `pickup` (F, Space): it answers in the talk, does nothing in the shop. */
  confirms: (code: string) => boolean;
  /** M4.16: name of that key, null = none is bound. */
  confirmKey: () => string | null;
  /** M6.1: quests in the dialogue and needed things in the shop. */
  extension?: DialogueExtension;
  needed?: NeededItems;
  /** Window for the key listener (tests: a fake target). */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface NpcWindowsLayer {
  readonly controller: NpcController;
  /** Dims the world behind an open window; the HUD puts it under every widget. */
  readonly scrim: HTMLElement;
  /** For the `Esc` order (`ui/escape.ts`). */
  readonly dialogueOpen: boolean;
  readonly shopLayer: ShopLayer | null;
  /** The focus is in the open window (its count field is no chat). */
  readonly hasFocus: boolean;
  /** `Esc`: a step back inside, then out of the shop or the talk. */
  escape(): void;
  /** Key `I`: the focus moves into the bag of the open shop; false = no shop. */
  focusBag(): boolean;
  /** Rectangle of the dialogue in client px, null = none (the picture moves above it). */
  dialogueRect(): DOMRect | null;
  /** Left edge of the open window in local px (inside the HUD zoom), null = none. */
  readonly windowLeft: number | null;
  /** The dark behind the dialogue leaves a lit place around this point (client px); null = none. */
  lightPair(at: { x: number; y: number } | null): void;
  onInventoryDelta(message: InventoryDeltaMessage): void;
  /** True = shown on the leaf. */
  onInventoryRejected(message: InventoryRejectedMessage): boolean;
  onShopRejected: ShopNet['onShopRejected'];
  /** Own level changed. */
  refresh(): void;
  destroy(): void;
}

const DEFAULT_SHOP_RULES: NpcGuide['shop'] = {
  maxBuyQty: 99,
  buybackSlots: 10,
  confirmPriceShare: 0.5,
};

export function createNpcWindows(options: NpcWindowsOptions): NpcWindowsLayer {
  const { t, slot, guide, catalog, model, world } = options;
  const extension = options.extension ?? NO_DIALOGUE_EXTENSION;
  const needed = options.needed ?? NO_NEEDED_ITEMS;
  const rules = guide?.shop ?? DEFAULT_SHOP_RULES;
  const people = new Map<string, NpcGuideEntry>(
    Object.values(guide?.zones ?? {}).flatMap((zone) => zone.map((entry) => [entry.id, entry])),
  );
  let dialogue: { npcId: string; window: DialogueWindow } | null = null;
  let shop: ShopWindow | null = null;

  /** Somebody of a newer content still gets a window with the names by convention. */
  const personOf = (npcId: string) =>
    people.get(npcId) ?? {
      id: npcId,
      nameKey: `${npcId}.name`,
      role: 'trader' as const,
      roleKey: `${npcId}.role`,
    };

  /** A window never takes the focus from a text the player is writing. */
  const mayFocus = () => {
    const { activeElement } = document;
    return !isTextEntry(activeElement) || slot.contains(activeElement);
  };

  const net = new ShopNet({
    send: options.send,
    model,
    inventory: options.inventory,
    budget: options.budget,
    settled: (outcome) => settled(outcome),
  });

  function settled(outcome: ShopOutcome): void {
    if (shop) shop.settled(outcome);
    else if (outcome.kind === 'refused') options.notice(outcome.i18nKey, outcome.params);
  }

  const controller: NpcController = new NpcController({
    send: options.send,
    movement: options.movement,
    notice: options.notice,
    world: {
      setWalkingTo: (npcId) => world.layer.setWalkingTo(npcId),
      conversation: (npcId) => world.conversation(npcId),
    },
    windows: {
      showDialogue(message) {
        const takeFocus = mayFocus();
        dropShop();
        if (dialogue?.npcId !== message.npcId) {
          dropDialogue();
          const window = createDialogueWindow({
            t,
            person: personOf(message.npcId),
            extension,
            heard: controller.heard,
            choose: (optionId) => controller.choose(optionId),
            close: () => controller.close(),
            mayFocus,
            confirms: options.confirms,
            confirmKey: options.confirmKey,
          });
          dialogue = { npcId: message.npcId, window };
        }
        enter(dialogue.window.element);
        dialogue.window.show(message, takeFocus);
      },
      showShop(message, first) {
        if (!catalog) return;
        const takeFocus = mayFocus();
        if (first || !shop) {
          dropShop();
          dialogue?.window.element.remove();
          shop = createShopWindow({
            t,
            person: personOf(message.npcId),
            greeting: merchantLine(message.npcId),
            catalog,
            model,
            needed,
            buyer: options.buyer,
            start: (request) => net.start(message.npcId, request),
            busy: () => net.busy,
            maxBuyQty: rules.maxBuyQty,
            confirmPriceShare: rules.confirmPriceShare,
            committed: () => {
              options.sounds.coins();
              world.layer.gesture(message.npcId, 'yes');
            },
            close: () => controller.close(),
          });
          enter(shop.element);
          shop.open(message, true, takeFocus);
        } else shop.open(message, false, false);
      },
      setBuyback: (entries) => shop?.setBuyback(entries),
      hide() {
        const { activeElement } = document;
        const focused = activeElement instanceof HTMLElement && slot.contains(activeElement);
        dropShop();
        dropDialogue();
        net.reset();
        // The keys go back to the world.
        if (focused) activeElement.blur();
      },
    },
    viewChanged(view, before) {
      scrim.classList.toggle('is-on', view !== 'none');
      if (before === 'none') options.sounds.open();
      else if (view === 'none') options.sounds.close();
      options.viewChanged(view);
    },
  });

  const scrim = h('span', 'rl-scrim', { 'aria-hidden': true }, gradients());

  /** „Again“ line of the merchant by the content's convention, else the words of this talk. */
  function merchantLine(npcId: string): string {
    const key = `npc_text.${npcId.slice(npcId.indexOf('.') + 1)}.again`;
    const again = t(key);
    return again === key && controller.greeting !== null ? t(controller.greeting) : again;
  }

  function enter(element: HTMLElement): void {
    if (element.parentElement === slot) return;
    element.classList.add('is-entering');
    slot.append(element);
  }

  function dropShop(): void {
    shop?.element.remove();
    shop?.destroy();
    shop = null;
  }

  function dropDialogue(): void {
    dialogue?.window.element.remove();
    dialogue?.window.destroy(); // M6.1
    dialogue = null;
  }

  const openWindow = (): { element: HTMLElement; key(event: KeyboardEvent): KeyUse } | null => {
    if (controller.view === 'none' || !options.keysEnabled()) return null;
    if (controller.view !== 'shop') return dialogue?.window ?? null;
    const desk = shop;
    return (
      desk && {
        element: desk.element,
        // M4.16: nobody buys by accident, and nobody talks to somebody else behind the shop.
        key(event) {
          const use = desk.key(event);
          return use === 'pass' && options.confirms(event.code) ? 'used' : use;
        },
      }
    );
  };
  const unbindKeys = bindWindowKeys(options.keyTarget ?? window, { current: openWindow });

  return {
    controller,
    scrim,
    get dialogueOpen() {
      return controller.view === 'dialogue';
    },
    get shopLayer() {
      return shop?.layer ?? null;
    },
    get hasFocus() {
      const element = shop?.element ?? dialogue?.window.element;
      return element?.contains(document.activeElement) === true;
    },
    escape() {
      if (shop) {
        if (!shop.escape()) controller.close(); // M4.16: the shop and the talk with it
      } else if (dialogue && !dialogue.window.escape()) controller.close();
    },
    focusBag() {
      shop?.focusBag();
      return shop !== null;
    },
    dialogueRect: () =>
      controller.view === 'dialogue' && dialogue
        ? dialogue.window.element.getBoundingClientRect()
        : null,
    get windowLeft() {
      const element = shop?.element ?? (controller.view === 'dialogue' && dialogue?.window.element);
      if (!element) return null;
      const { left, width } = element.getBoundingClientRect();
      return width > 0 ? Math.round((left * element.offsetWidth) / width) : null;
    },
    lightPair(at) {
      scrim.classList.toggle('is-lit', at !== null);
      if (!at) return;
      setVars(scrim, {
        '--lit-x': `${((at.x / window.innerWidth) * 100).toFixed(1)}%`,
        '--lit-y': `${((at.y / window.innerHeight) * 100).toFixed(1)}%`,
      });
    },
    onInventoryDelta: (message) => net.onDelta(message),
    onInventoryRejected: (message) => net.onInventoryRejected(message),
    onShopRejected: (message) => net.onShopRejected(message),
    refresh: () => shop?.refresh(),
    destroy() {
      controller.reset();
      unbindKeys();
      scrim.remove();
    },
  };
}
