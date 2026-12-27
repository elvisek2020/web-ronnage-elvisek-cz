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

function setup(staff: boolean, register: (() => void) | null = null) {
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
    staff,
    register,
    ...actions,
  });
  const root = opened[0]?.content as unknown as FakeElement;
  const item = (label: string) =>
    find(root, (node) => node.classList.contains('menu-item') && node.textContent === label);
  return { menu, root, item, actions, closed };
}

describe('openGameMenu (M4.15)', () => {
  beforeEach(installFakeDocument);

  it('keeps the menu open under „Správa hry“ and „Zpětná vazba“', () => {
    const { item, actions, closed } = setup(true);
    item('ui.admin.menu_item').click();
    item('ui.bug_report.menu_item').click();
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

  it('has no hall of fame: it stands at the totems in the world (ADR 0065)', () => {
    const { root } = setup(true);
    const labels = findAll(root, byClass('menu-item')).map((node) => node.textContent);
    expect(labels).toContain('ui.menu.resume');
    expect(labels.filter((label) => label?.includes('fame'))).toEqual([]);
  });

  it('leaves the world, but does not sign out: that is on the title screen', () => {
    const { root } = setup(true);
    expect(findAll(root, byClass('menu-item')).map((node) => node.textContent)).toEqual([
      'ui.menu.resume',
      'ui.menu.settings',
      'ui.admin.menu_item',
      'ui.bug_report.menu_item',
      'ui.menu.leave',
    ]);
  });

  it('G1: a guest gets the way to an account above the way out, and no feedback', () => {
    const register = vi.fn();
    const { root, item } = setup(false, register);
    expect(
      findAll(root, byClass('menu-item'))
        .filter((node) => !node.hidden)
        .map((node) => node.textContent),
    ).toEqual(['ui.menu.resume', 'ui.menu.settings', 'ui.guest.register', 'ui.menu.leave']);
    item('ui.guest.register').click();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('is only the title and the items, no lines of help under them', () => {
    const { root } = setup(false);
    expect(root.children).toHaveLength(2);
    expect(findAll(root, byClass('game-menu__list'))).toHaveLength(1);
  });
});
