import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNullGameAudio } from '../audio';
import { createSettingsStore } from '../settings/settings-store';
import {
  byClass,
  byTestId,
  find,
  findAll,
  installFakeDocument,
  type FakeElement,
} from './admin/test-dom';
import { openGameMenu } from './game-menu';
import type { OverlayHost, OverlayOptions } from './overlay';

function setup(staff: boolean) {
  const opened: OverlayOptions[] = [];
  const closed = vi.fn();
  const overlays: OverlayHost = {
    open(options) {
      opened.push(options);
      return {
        element: options.content,
        closed: false,
        close: () => {
          closed();
          options.onClose?.();
        },
      };
    },
    depth: 0,
    closeTop: () => false,
    closeAll: () => undefined,
  };
  const actions = {
    admin: vi.fn(),
    hallOfFame: vi.fn(),
    reportBug: vi.fn(),
    onClosed: vi.fn(),
  };
  const menu = openGameMenu({
    t: (key) => key,
    overlays,
    settings: createSettingsStore({ storage: null }),
    audio: createNullGameAudio(),
    version: '1',
    leave: vi.fn(),
    logout: vi.fn(),
    staff,
    ...actions,
  });
  const root = opened[0]?.content as unknown as FakeElement;
  const item = (label: string) =>
    find(root, (node) => node.classList.contains('menu-item') && node.textContent === label);
  return { menu, root, item, actions, closed };
}

describe('openGameMenu (M4.15)', () => {
  beforeEach(installFakeDocument);

  it('keeps the menu open under „Správa hry“ and „Nahlásit chybu“', () => {
    const { item, actions, closed } = setup(true);
    item('ui.admin.menu_item').click();
    item('ui.bug_report.menu_item').click();
    item('ui.fame.menu_item').click(); // M4.19
    expect(actions.hallOfFame).toHaveBeenCalledTimes(1);
    expect(actions.admin).toHaveBeenCalledTimes(1);
    expect(actions.reportBug).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    item('ui.menu.resume').click();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(actions.onClosed).toHaveBeenCalledTimes(1);
  });

  it('shows „Správa hry“ only to staff and follows a role change', () => {
    const { menu, root, item } = setup(false);
    const admin = find(root, byTestId('menu-admin'));
    expect(admin.hidden).toBe(true);
    menu.setStaff(true);
    expect(admin.hidden).toBe(false);
    admin.focus();
    menu.setStaff(false);
    expect(admin.hidden).toBe(true);
    expect(document.activeElement).toBe(item('ui.menu.resume'));
  });

  it('says nothing about where the keys are (H6)', () => {
    const { root } = setup(false);
    expect(findAll(root, byClass('game-menu__note'))).toHaveLength(1);
  });
});
