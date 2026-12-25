/**
 * The action bar of the own character: what a place does, and its changes on their way to the server (M7, ADR 0032, M4.10,
 * M4.16; docs/modules/client-skills.md). The bar itself is `SkillClientState.hotbar`, its picture `ui/action-bar.ts`.
 */
import type { HotbarEntry } from '@ronnage/protocol';
import type { WorldContext } from '../../host/context';
import type { Bag } from '../../host/tokens';
import type { PlayerActions } from '../../input/player-actions';
import { placeOf, type BarPages } from '../../skills/bar-pages';
import type { HotbarSet } from '../../skills/hotbar-outbox';
import type { SkillClientState } from '../../skills/skill-state';
import { dropMessages, hotbarPayload } from '../../ui/hotbar-drag';
import { draughtItemId, firstStackOf } from '../../ui/hotbar-item-slot';
import { firstEmptySlot } from '../../ui/skill-book-model';
import type { SkillBar } from './public';

/** A local cooldown this close to its end does not block a use (ms). */
export const READY_SLACK_MS = 150;

export interface BarParts {
  readonly ctx: Pick<WorldContext, 'items' | 'me' | 'notice' | 'send'>;
  readonly state: SkillClientState;
  readonly pages: Pick<BarPages, 'shown'>;
  readonly bag: Bag;
  readonly actions: Pick<PlayerActions, 'attack' | 'toggleSit'>;
  readonly useSkill: (skillId: string) => void;
  /** The entries are others now: the HUD and the book follow. */
  readonly shown: () => void;
}

export interface OwnBar extends SkillBar {
  dispose(): void;
}

export function createBar(parts: BarParts): OwnBar {
  const { ctx, state, pages, bag, actions, useSkill, shown } = parts;
  const { items, me, notice, send } = ctx;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /**
   * M4.10 (ADR 0036): `item_use` of the first stack in the bag (the server decides). None left → a notice; a running
   * shared cooldown → the text of the server.
   */
  const useItem = (itemId: string) => {
    if (!me.online) return;
    const stack = firstStackOf(bag.model.entries(), itemId);
    if (!stack) {
      notice('ui.hotbar_item.none_left');
      return;
    }
    const cooldown = bag.cooldown.at(performance.now());
    if (cooldown && cooldown.remainingMs > READY_SLACK_MS) {
      notice('error.inventory.cooldown', { seconds: Math.ceil(cooldown.remainingMs / 1000) });
      return;
    }
    bag.net.use(stack.instanceId);
  };

  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const flush = () => {
    stopTimer();
    const wait = state.flushHotbar(performance.now(), (set) => send('hotbar_set', set));
    shown();
    if (wait !== null) timer = setTimeout(flush, wait);
  };
  /**
   * Shows a change at once and sends its `hotbar_set`s as fast as the server takes them (`skills/hotbar-outbox.ts`);
   * `hotbar` confirms each, `hotbar_rejected` takes one back.
   */
  const change = (sets: readonly HotbarSet[]) => {
    if (!me.online || sets.length === 0) return;
    state.changeHotbar(sets);
    flush();
  };

  const bar: OwnBar = {
    press: (key) => bar.use(placeOf(pages.shown, key)),
    use(slot) {
      const entry = state.hotbar[slot] ?? null;
      if (entry === null) return;
      switch (entry.type) {
        case 'action':
          if (entry.id === 'attack') actions.attack();
          else actions.toggleSit();
          return;
        case 'item':
          useItem(entry.id);
          return;
        case 'draught': {
          // M4.18: the best one the character may drink and carries.
          const carried = { items: [...bag.model.entries()], catalog: items };
          const itemId = draughtItemId(entry.id, carried, me.level);
          if (itemId !== null) useItem(itemId);
          return;
        }
        default:
          useSkill(entry.id);
      }
    },
    clear: (slot) => change([{ slot, entry: null }]),
    drop(slot, payload) {
      const dropped = hotbarPayload(payload);
      if (dropped) change(dropMessages(state.hotbar, slot, dropped));
    },
    add(entry: HotbarEntry) {
      const slot = firstEmptySlot(state.hotbar);
      // M4.10: a thing has its own text (drag it onto a slot instead).
      if (slot === null)
        notice(entry.type === 'skill' ? 'ui.skills.bar_full' : 'ui.hotbar_item.bar_full');
      else change([{ slot, entry }]);
    },
    dispose: stopTimer,
  };
  return bar;
}
