/**
 * M6 (docs/milestones/M6.md §12, docs/modules/client-npc.md): everything a conversation needs in one
 * world visit: the controller, the trades and the two windows in the shared slot of the HUD
 * (`.hud__character-slot`). `features/npc/feature.ts` hands in the server's messages and wires it to the host.
 *
 * A window exists only while it is on screen: a closed one costs nothing.
 */
import type { ItemCatalog, NpcGuide, NpcGuideEntry } from '@ronnage/content-schema';
import type { InventoryDeltaMessage, InventoryRejectedMessage } from '@ronnage/protocol';
import type { NpcTalk, NpcViewPart } from '../../features/npc/public';
import { endsWalk, type MoveIntentSource } from '../../host/intents';
import { ESCAPE_ORDER, type ClientFeaturePart, type EscapePart } from '../../host/parts';
import type { MessageParams, Translate } from '../../i18n/translator';
import { isTextEntry } from '../../input/escape-key';
import type { InventoryModel } from '../../inventory/inventory-model';
import type { InventoryNet, InventorySend } from '../../inventory/inventory-net';
import type { MutationBudget } from '../../inventory/mutation-budget';
import {
  NO_DIALOGUE_EXTENSION,
  NO_NEEDED_ITEMS,
  type DialogueExtension,
  type NeededItems,
  type NpcLayer,
  type TalkTabPart,
} from '../../npc/contracts';
import { NpcController, type NpcView } from '../../npc/npc-controller';
import { talkShift, type Box } from '../../npc/talk-view';
import type { ShopLayer } from '../../shop/shop-desk';
import type { Buyer } from '../../shop/shop-model';
import { ShopNet, type ShopOutcome } from '../../shop/shop-net';
import { reportLater } from '../../util/report-later';
import { leftInHud } from '../dom';
import { bindWindowKeys, type KeyUse } from '../ledger';
import { createShopWindow, type ShopWindow } from '../shop';
import { CONFIRM_AFTER_MS, createDialogueWindow, type DialogueWindow } from './dialogue-window';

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
  /** Where the two who talk are drawn (client px), null = nobody is seen. */
  talkBox: () => Box | null;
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
  /** A conversation began, with the text of its first node, or is over (`NpcController`). */
  began: (npcId: string, textKey: string) => void;
  /** R2.2: that text stands on the leaf now: at once, or after the page of a quest that came first. */
  greeted: (npcId: string, textKey: string) => void;
  ended: () => void;
  /** M6.1: quests in the dialogue and needed things in the shop, asked for when a window opens; null = none. */
  quests: () => { extension: DialogueExtension; needed: NeededItems } | null;
  /** Window for the key listener (tests: a fake target). */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface NpcWindowsLayer {
  readonly controller: NpcController;
  /** M4.20: the talk, the shop and a guest are one window for the host. */
  readonly part: ClientFeaturePart;
  /** M6.5: windows of other features in the place of the talk (`NPC_TALK`). */
  readonly registerView: NpcTalk['registerView'];
  readonly showView: NpcTalk['showView'];
  /** V3: tabs of other features in the talk. */
  readonly registerTab: NpcTalk['registerTab'];
  /** Key `I`: the focus moves into the bag of the open shop (or guest window); false = there is none. */
  focusBag(): boolean;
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

/**
 * A double click on „Obchod“ or „Úschova“: its second half lands on the window that came up in between, where it would
 * buy the thing or carry off the stack under the pointer. Clicks count here from the first one that began here.
 */
function dropRestOfClick(element: HTMLElement): void {
  let began = false;
  element.addEventListener(
    'click',
    (event) => {
      if (!(event.detail > 1)) began = true;
      else if (!began) event.stopImmediatePropagation();
    },
    { capture: true },
  );
}

export function createNpcWindows(options: NpcWindowsOptions): NpcWindowsLayer {
  const { t, slot, guide, catalog, model, world } = options;
  const rules = guide?.shop ?? DEFAULT_SHOP_RULES;
  const people = new Map<string, NpcGuideEntry>(
    Object.values(guide?.zones ?? {}).flatMap((zone) => zone.map((entry) => [entry.id, entry])),
  );
  let dialogue: { npcId: string; window: DialogueWindow } | null = null;
  let shop: ShopWindow | null = null;
  /** M6.5 */
  const views = new Map<NpcViewPart['id'], NpcViewPart>();
  /** V3 */
  const tabs: TalkTabPart[] = [];
  let guest: { readonly part: NpcViewPart; readonly element: HTMLElement } | null = null;
  let shopSinceMs = 0;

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
        // From the shop only a new conversation leads back here (M4.16).
        const again = shop === null && dialogue?.npcId === message.npcId;
        dropShop();
        if (!dialogue || !again) {
          dropDialogue();
          const window = createDialogueWindow({
            t,
            person: personOf(message.npcId),
            extension: options.quests()?.extension ?? NO_DIALOGUE_EXTENSION,
            tabs: tabs.filter((tab) => tab.offers(message.npcId)),
            heard: controller.heard,
            choose: (optionId) => controller.choose(optionId),
            close: () => controller.close(),
            greeted: (textKey) => options.greeted(message.npcId, textKey),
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
            needed: options.quests()?.needed ?? NO_NEEDED_ITEMS,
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
          dropRestOfClick(shop.element);
          shopSinceMs = performance.now();
          enter(shop.element);
          shop.open(message, true, takeFocus);
        } else shop.open(message, false, false);
      },
      setBuyback: (entries) => shop?.setBuyback(entries),
      showGuest(id, npcId) {
        const part = views.get(id)!;
        const takeFocus = mayFocus();
        dropShop();
        dropDialogue();
        guest = { part, element: part.mount(slot, npcId, takeFocus) };
        dropRestOfClick(guest.element);
        guest.element.classList.add('is-entering');
      },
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
      if (before === 'none') options.sounds.open();
      else if (view === 'none') options.sounds.close();
      options.viewChanged(view);
    },
    began: (npcId, textKey) => {
      options.began(npcId, textKey);
      if (dialogue?.window.greetingWaits !== true) options.greeted(npcId, textKey);
    },
    ended: options.ended,
  });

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

  /** The shop, or the guest: what stands in the place of the dialogue. */
  function dropShop(): void {
    const left = guest;
    guest = null;
    left?.element.remove();
    try {
      left?.part.unmount();
    } catch (cause) {
      // Its fault must not keep the talk open.
      reportLater(new Error(`view ${left?.part.id} unmount failed: ${String(cause)}`, { cause }));
    }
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
    if (controller.view === 'dialogue') return dialogue?.window ?? null;
    const host = guest;
    const desk = host
      ? { element: host.element, key: (event: KeyboardEvent) => host.part.key(event) }
      : shop;
    return (
      desk && {
        element: desk.element,
        // M4.16: nobody buys by accident, and nobody talks to somebody else behind the shop.
        key(event) {
          // The second of two quick presses on „Obchod“ would buy what the shop opened on.
          const soon = !host && performance.now() - shopSinceMs < CONFIRM_AFTER_MS;
          if (soon && event.key === 'Enter') return 'used';
          const use = desk.key(event);
          return use === 'pass' && options.confirms(event.code) ? 'used' : use;
        },
      }
    );
  };
  const unbindKeys = bindWindowKeys(options.keyTarget ?? window, { current: openWindow });

  const reset = () => controller.reset();

  const dialogueRect = () =>
    controller.view === 'dialogue' && dialogue
      ? dialogue.window.element.getBoundingClientRect()
      : null;

  /** `Esc`: a step back inside, then out of the shop or the guest (M4.16: and the talk with it) or the talk. */
  function escape(): void {
    if (guest) {
      if (!guest.part.escape()) controller.close();
    } else if (shop) {
      if (!shop.escape()) controller.close();
    } else if (dialogue && !dialogue.window.escape()) controller.close();
  }
  const inShop = (order: number, layer: ShopLayer): EscapePart => ({
    order,
    active: () => shop?.layer === layer,
    run: escape,
  });

  return {
    controller,
    part: {
      windows: [
        {
          id: 'npc',
          group: 'large',
          isOpen: () => controller.view !== 'none',
          close: () => controller.close(),
          rect: dialogueRect,
          left: () =>
            leftInHud(
              shop?.element ??
                guest?.element ??
                (controller.view === 'dialogue' ? dialogue?.window.element : null),
            ),
          // Above the dialogue stand the two who talk, not only the own figure, and in the light.
          picture() {
            const rect = dialogueRect();
            const pair = rect && options.talkBox();
            if (!pair) return null;
            const shift = talkShift(pair, rect.top, window.innerWidth);
            const x = (pair.left + pair.right) / 2 - shift.x;
            return { shift, lit: { x, y: (pair.top + pair.bottom) / 2 - shift.y } };
          },
          dims: true,
          coversChat: 'always',
          takesKey: true,
          // The count field of the shop, a field of the guest.
          hasFocus: () =>
            (shop?.element ?? guest?.element ?? dialogue?.window.element)?.contains(
              document.activeElement,
            ) === true,
        },
      ],
      escape: [
        inShop(ESCAPE_ORDER.question, 'question'),
        inShop(ESCAPE_ORDER.inside, 'sale_list'),
        inShop(ESCAPE_ORDER.window, 'window'),
        {
          order: ESCAPE_ORDER.window,
          active: () => guest !== null || controller.view === 'dialogue',
          run: escape,
        },
      ],
      otherIntent: (kind) => {
        if (endsWalk(kind)) controller.otherIntent();
      },
      // The server has no conversation of ours any more (a maintenance drain sends no `npc_closed`).
      selfReady: reset,
      roomChanged: reset,
      died: reset,
    },
    registerView(view) {
      if (views.has(view.id)) throw new Error(`the view "${view.id}" is registered twice`);
      views.set(view.id, view);
    },
    registerTab(tab) {
      if (tabs.some(({ id }) => id === tab.id))
        throw new Error(`the tab "${tab.id}" is registered twice`);
      tabs.push(tab);
    },
    showView: (id, npcId) => views.has(id) && controller.showGuest(id, npcId),
    focusBag() {
      shop?.focusBag();
      guest?.part.focusBag();
      return shop !== null || guest !== null;
    },
    onInventoryDelta: (message) => net.onDelta(message),
    onInventoryRejected: (message) => net.onInventoryRejected(message),
    onShopRejected: (message) => net.onShopRejected(message),
    refresh: () => shop?.refresh(),
    destroy() {
      controller.reset();
      unbindKeys();
    },
  };
}
