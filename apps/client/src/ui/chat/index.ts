/**
 * M4.7 chat UI composition (docs/milestones/M4.7.md §10, docs/modules/client-chat.md): one per
 * world visit. Creates the controller and the panel, the name context menu, the report dialog,
 * the chat settings overlay and the window key listener (Enter / `/`). The app only mounts
 * `element` (`WorldHud.mountChat`), hands over the room (`setRoom` from `onRoom`), reports the own
 * `dead` flag and destroys it when leaving the world.
 *
 * Chat collapse (M4.8.1): the collapse model (`chat-collapse.ts`, stored in the
 * chat settings field `collapsed`) and the window listener of the rebindable `chat_toggle` key
 * (default H; the world input ignores that action) live here too.
 */
import './chat.css';
import { isPhoneMode } from '../../input/phone-mode';
import type { SuperStateMessage } from '@ronnage/protocol';
import type { ChatMaskFilter } from '@ronnage/shared';
import type { MessageParams, Translate } from '../../i18n/translator';
import { actionsByCode, primaryKeyText, type KeyBindings } from '../../input/keymap';
import {
  bindChatKeys,
  ChatController,
  type ChatBubbleSink,
  type ChatRoom,
  type ChatSend,
} from '../../chat/chat-controller';
import type { ChatSettingsStore } from '../../chat/chat-settings';
import {
  ChatCollapseModel,
  chatSettingsCollapseStorage,
  chatToggleKeyAction,
} from './chat-collapse';
import type { OverlayHost } from '../overlay';
import { createChatPanel } from './chat-panel';
import { openChatSettings } from './chat-settings-panel';
import { openChatContextMenu } from './context-menu';
import { setWhisper } from './player-menu-rows';
import { openReportDialog } from './report-dialog';

export interface ChatUiOptions {
  t: Translate;
  overlays: OverlayHost;
  settings: ChatSettingsStore;
  filter: ChatMaskFilter | null;
  /** GM quick mute length (`bakedContextMuteMinutes()`); null = no quick mute entry. */
  contextMuteMinutes?: number | null;
  ownName: string;
  /** `ZoneConnection.send`. */
  send: ChatSend;
  /** `WorldView` (null without WebGL). */
  bubbles: ChatBubbleSink | null;
  /** HUD toast (`WorldHud.showNotice`). */
  toast: (i18nKey: string, params?: MessageParams) => void;
  /** Enter / `/` may open the input (`App.inWorld`). */
  canOpen: () => boolean;
  /** Current key bindings: a `/` bound to a game action stays that action. */
  bindings: () => KeyBindings;
  /** M4.8 `/sednout` (null = toggle) and `/vstat` (false): `App.requestSit`. */
  sit?: (sit: boolean | null) => void;
  /** M7 `/assist <name>`: `App.assist` (the notice to show, null when it worked). */
  assist?: (name: string) => { i18nKey: string; params?: MessageParams } | null;
  /** M4.15 `/gm super` without on/off: the current state (`super_state`). */
  superState?: () => SuperStateMessage;
  /** G1: the character has the name of a guest and cannot write: a sentence stands instead of the line for it. */
  silent?: boolean;
  /** Window for the key listener (tests: a fake target). */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** M5: display name of an item or currency id (GM give results). */
  itemName?: (itemId: string) => string;
}

export interface ChatUi {
  readonly element: HTMLElement;
  readonly controller: ChatController;
  /** Hide / show state of the panel (the `chat_toggle` key is already bound). */
  readonly collapse: ChatCollapseModel;
  setRoom(room: ChatRoom | null): void;
  ownDeadChanged(dead: boolean): void;
  /** M6: a window over the chat: only the input line stays, with a count of new messages. */
  setCovered(covered: boolean): void;
  /** The menu of a player (whisper, block, report) for a button outside the chat. */
  openPlayerMenu(name: string): void;
  destroy(): void;
}

export function createChatUi(options: ChatUiOptions): ChatUi {
  const { t, overlays, settings } = options;
  const collapse = new ChatCollapseModel(
    // On a phone the open chat covers half of the page: it begins closed and the choice of the account stays.
    isPhoneMode()
      ? { load: () => true, save: () => undefined }
      : chatSettingsCollapseStorage(settings),
  );
  const controller = new ChatController({
    t,
    send: options.send,
    settings,
    filter: options.filter,
    contextMuteMinutes: options.contextMuteMinutes ?? null,
    ownName: options.ownName,
    bubbles: options.bubbles,
    toast: options.toast,
    ...(options.sit ? { sit: options.sit } : {}),
    ...(options.itemName ? { itemName: options.itemName } : {}),
    ...(options.assist ? { assist: options.assist } : {}),
    ...(options.superState ? { superState: options.superState } : {}),
    silent: options.silent === true,
  });

  const silent = options.silent === true;
  const report = (name: string) => openReportDialog({ t, overlays, controller, name });
  const openMenu = (name: string, viaPointer: boolean) =>
    openChatContextMenu({
      t,
      overlays,
      controller,
      name,
      viaPointer,
      silent,
      whisper: (text) => panel.open(text, true),
      report,
    });
  const panel = createChatPanel({
    t,
    controller,
    settings,
    openContextMenu: openMenu,
    openSettings: (viaPointer) =>
      openChatSettings({ t, overlays, controller, settings, viaPointer }),
    collapse,
    silent,
    toggleKeyText: () => {
      const bindings = options.bindings();
      return bindings.chat_toggle.some((code) => code !== null)
        ? primaryKeyText(bindings, 'chat_toggle', t)
        : null;
    },
  });
  const unsubscribeReport = controller.onReportRequest(report);
  if (!silent) setWhisper((name) => panel.open(controller.whisperDraft(name), true));

  let boundFor: KeyBindings | null = null;
  let bound: ReadonlyMap<string, unknown> = new Map();
  const unbindKeys = bindChatKeys(options.keyTarget ?? window, {
    state: () => ({
      canOpen: !silent && options.canOpen() && !panel.isOpen,
      isBound: (code) => {
        const bindings = options.bindings();
        if (bindings !== boundFor) {
          boundFor = bindings;
          bound = actionsByCode(bindings);
        }
        return bound.has(code);
      },
    }),
    open: (prefill) => panel.open(prefill),
  });
  const keyTarget = options.keyTarget ?? window;
  const onToggleKey = (event: Event) => {
    const key = event as KeyboardEvent;
    const toggle = chatToggleKeyAction(key, {
      canToggle: options.canOpen(),
      bindings: options.bindings(),
    });
    if (!toggle) return;
    key.preventDefault();
    collapse.toggle();
  };
  keyTarget.addEventListener('keydown', onToggleKey);

  return {
    element: panel.element,
    controller,
    collapse,
    setRoom: (room) => controller.setRoom(room),
    ownDeadChanged: (dead) => controller.ownDeadChanged(dead),
    setCovered: (covered) => panel.setCovered(covered),
    openPlayerMenu: (name) => void openMenu(name, true),
    destroy() {
      setWhisper(null);
      unbindKeys();
      keyTarget.removeEventListener('keydown', onToggleKey);
      unsubscribeReport();
      panel.destroy();
      controller.destroy();
    },
  };
}
