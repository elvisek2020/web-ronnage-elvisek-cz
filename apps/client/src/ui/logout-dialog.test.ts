import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  byAttr,
  byClass,
  byTestId,
  find,
  findAll,
  installFakeDocument,
  type FakeElement,
} from './admin/test-dom';
import { openLogoutDialog } from './logout-dialog';
import type { OverlayHost, OverlayOptions } from './overlay';

function setup() {
  const opened: OverlayOptions[] = [];
  const calls: string[] = [];
  const overlays: OverlayHost = {
    open(options) {
      opened.push(options);
      return { element: options.content, closed: false, close: () => void calls.push('close') };
    },
    depth: 0,
    closeTop: () => false,
    closeAll: () => undefined,
  };
  const confirm = vi.fn(() => void calls.push('logout'));
  openLogoutDialog({ t: (key) => key, overlays, confirm });
  const [options] = opened;
  if (!options) throw new Error('no dialog');
  return { options, root: options.content as unknown as FakeElement, calls };
}

describe('openLogoutDialog', () => {
  beforeEach(installFakeDocument);

  it('starts on the safe button, which only closes it', () => {
    const { root, calls } = setup();
    const focused = findAll(root, byAttr('data-autofocus', ''));
    expect(focused).toEqual([find(root, byTestId('logout-cancel'))]);
    focused[0]?.click();
    expect(calls).toEqual(['close']);
  });

  it('signs out after the second button only, once the dialog is gone', () => {
    const { root, calls } = setup();
    expect(findAll(root, byClass('button'))).toHaveLength(2);
    find(root, byTestId('logout-confirm')).click();
    expect(calls).toEqual(['close', 'logout']);
  });

  it('may be left with Esc and beside the dialog', () => {
    const { options } = setup();
    expect(options.keepOpen).toBeUndefined();
    expect(options.closeOnScrim).toBeUndefined();
    expect(options.label).toBe('ui.title.logout_title');
  });
});
