/**
 * M4.7 chat UI composition (docs/milestones/M4.7.md §10, docs/modules/client-chat.md): one per
 * world visit. Creates the controller and the panel, the name context menu, the report dialog,
 * the chat settings overlay and the window key listener (Enter / `/`). The app only mounts
 * `element` (`WorldHud.mountChat`), hands over the room (`setRoom` from `onRoom`), reports the own
 * `dead` flag and destroys it when leaving the world.
 */
import './chat.css';
import type { ChatMaskFilter } from '@ronnage/shared';
import type { MessageParams, Translate } from '../../i18n/translator';
import { actionsByCode, type KeyBindings } from '../../input/keymap';
import {
  bindChatKeys,
  ChatController,
  type ChatBubbleSink,
  type ChatRoom,
  type ChatSend,
} from '../../chat/chat-controller';
import type { ChatSettingsStore } from '../../chat/chat-settings';
import type { OverlayHost } from '../overlay';
import { createChatPanel } from './chat-panel';
import { openChatSettings } from './chat-settings-panel';
import { openChatContextMenu } from './context-menu';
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
  /** Window for the key listener (tests: a fake target). */
  keyTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface ChatUi {
  readonly element: HTMLElement;
  readonly controller: ChatController;
  setRoom(room: ChatRoom | null): void;
  ownDeadChanged(dead: boolean): void;
  destroy(): void;
}

export function createChatUi(options: ChatUiOptions): ChatUi {
  const { t, overlays, settings } = options;
  const controller = new ChatController({
    t,
    send: options.send,
    settings,
    filter: options.filter,
    contextMuteMinutes: options.contextMuteMinutes ?? null,
    ownName: options.ownName,
    bubbles: options.bubbles,
    toast: options.toast,
  });

  const report = (name: string) => openReportDialog({ t, overlays, controller, name });
  const panel = createChatPanel({
    t,
    controller,
    settings,
    openContextMenu: (name, viaPointer) =>
      openChatContextMenu({
        t,
        overlays,
        controller,
        name,
        viaPointer,
        whisper: (text) => panel.open(text, true),
        report,
      }),
    openSettings: (viaPointer) =>
      openChatSettings({ t, overlays, controller, settings, viaPointer }),
  });
  const unsubscribeReport = controller.onReportRequest(report);

  let boundFor: KeyBindings | null = null;
  let bound: ReadonlyMap<string, unknown> = new Map();
  const unbindKeys = bindChatKeys(options.keyTarget ?? window, {
    state: () => ({
      canOpen: options.canOpen() && !panel.isOpen,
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

  return {
    element: panel.element,
    controller,
    setRoom: (room) => controller.setRoom(room),
    ownDeadChanged: (dead) => controller.ownDeadChanged(dead),
    destroy() {
      unbindKeys();
      unsubscribeReport();
      panel.destroy();
      controller.destroy();
    },
  };
}
