import { describe, expect, it, vi } from 'vitest';
import type { ClientSystem } from '../desktop/client-system';
import { createFullscreen, inOwnWindow, installHint, type FullscreenPage } from './fullscreen';
import { fullscreenHintKey } from './settings/fullscreen-row';

function setup(
  options: { shell?: boolean; mac?: boolean; keyboard?: FullscreenPage['keyboard'] } = {},
) {
  const listeners: Record<string, () => void> = {};
  const add = (type: string, run: unknown) => {
    listeners[type] = run as () => void;
  };
  const screen = { width: 1728, height: 1117 };
  const win = { innerWidth: 1728, innerHeight: 1000, screen, addEventListener: add };
  const doc = {
    fullscreenElement: null as object | null,
    fullscreenEnabled: true,
    documentElement: {
      requestFullscreen: vi.fn(() => {
        doc.fullscreenElement = doc.documentElement;
        win.innerHeight = screen.height;
        listeners.fullscreenchange?.();
        return Promise.resolve();
      }),
    },
    exitFullscreen: vi.fn(() => {
      doc.fullscreenElement = null;
      win.innerHeight = 1000;
      listeners.fullscreenchange?.();
      return Promise.resolve();
    }),
    addEventListener: add,
  };
  const make = () =>
    createFullscreen({
      document: doc,
      window: win,
      keyboard: options.keyboard,
      shell: options.shell ?? false,
      mac: options.mac ?? false,
    } as unknown as FullscreenPage);
  return { doc, win, screen, make, emit: (type: string) => listeners[type]?.() };
}

describe('full screen', () => {
  it('fills the screen, keeps Esc for the game where it can, and tells every change once', async () => {
    const lock = vi.fn(() => Promise.resolve());
    const { make, emit } = setup({ keyboard: { lock } });
    const full = make();
    const changed = vi.fn();
    full.onChange(changed);
    expect(full.on).toBe(false);
    expect(await full.set(true)).toBe('ok');
    emit('resize'); // the same change once more
    expect(full.on).toBe(true);
    expect(lock).toHaveBeenCalledWith(['Escape']);
    expect(full.keepsEscape).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await full.set(false)).toBe('ok');
    expect(full.on).toBe(false);
  });

  it('works without the keyboard lock (Safari) and with a refused one', async () => {
    const safari = setup().make();
    expect(await safari.set(true)).toBe('ok');
    expect(safari.keepsEscape).toBe(false);
    const refusing = setup({ keyboard: { lock: () => Promise.reject(new Error('no')) } }).make();
    expect(await refusing.set(true)).toBe('ok');
    expect(refusing.keepsEscape).toBe(false);
  });

  it('sees a full-screen window; only the desktop app can leave it from the page', async () => {
    const browser = setup();
    browser.win.innerHeight = browser.screen.height;
    const full = browser.make();
    expect(full.on).toBe(true);
    expect(await full.set(false)).toBe('unavailable');
    const app = setup({ shell: true });
    app.win.innerHeight = app.screen.height;
    expect(await app.make().set(false)).toBe('ok');
    expect(app.doc.documentElement.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(app.doc.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('says how to leave it: only a full-screen page has something to do with Esc', async () => {
    const lock = () => Promise.resolve();
    const app = setup({ shell: true, mac: true, keyboard: { lock } });
    const full = app.make();
    const changed = vi.fn();
    full.onChange(changed);
    expect(fullscreenHintKey(full)).toBe('ui.fullscreen.hint_locked');
    app.win.innerHeight = app.screen.height;
    app.emit('resize');
    expect(fullscreenHintKey(full)).toBe('ui.fullscreen.hint_window_app');
    expect(full.windowKey).toBe('Ctrl+Cmd+F');
    await full.set(true); // the page as well: still on, but Esc means something now
    expect(fullscreenHintKey(full)).toBe('ui.fullscreen.hint_locked');
    expect(changed).toHaveBeenCalledTimes(2);

    const browser = setup();
    browser.win.innerHeight = browser.screen.height;
    expect(fullscreenHintKey(browser.make())).toBe('ui.fullscreen.hint_window');
    expect(browser.make().windowKey).toBe('F11');
    browser.doc.fullscreenEnabled = false;
    expect(fullscreenHintKey(browser.make())).toBe('ui.fullscreen.unavailable');
  });

  it('says when the browser refuses or does not know it', async () => {
    const { doc, make } = setup();
    doc.documentElement.requestFullscreen.mockRejectedValueOnce(new Error('no gesture'));
    expect(await make().set(true)).toBe('failed');
    doc.fullscreenEnabled = false;
    expect(make().supported).toBe(false);
    expect(await make().set(true)).toBe('unavailable');
  });
});

describe('own window of the browser', () => {
  const mac = { kind: 'browser', system: 'mac' } as const;
  const base =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const safari = `${base} Version/27.0 Safari/605.1.15`;
  const chrome = `${base} Chrome/140.0.0.0 Safari/537.36`;

  const hint = (client: ClientSystem, userAgent: string, ownWindow: boolean) =>
    installHint(client, { userAgent, maxTouchPoints: 0 }, ownWindow);

  it('knows the way of Safari, Chrome and Edge', () => {
    expect(hint(mac, safari, false)).toBe('safari');
    expect(hint(mac, chrome, false)).toBe('chromium');
    expect(hint({ kind: 'browser', system: 'win' }, `${chrome} Edg/140.0`, false)).toBe('chromium');
  });

  it('says nothing where it does not apply', () => {
    expect(hint(mac, safari, true)).toBeNull();
    expect(hint({ kind: 'shell', version: '1.0.0' }, chrome, false)).toBeNull();
    expect(hint({ kind: 'other' }, safari, false)).toBeNull();
    expect(hint(mac, 'Mozilla/5.0 (Macintosh) Gecko/20100101 Firefox/140.0', false)).toBeNull();
  });

  it('an iPad has a way of its own, in Safari and outside the icon (M6.7)', () => {
    const pad = (userAgent: string, ownWindow = false) =>
      installHint({ kind: 'other' }, { userAgent, maxTouchPoints: 5 }, ownWindow);
    expect(pad(safari)).toBe('ipad');
    expect(pad(safari, true)).toBeNull();
    // Safari that asks for pages of a phone, and Chrome, which has other menus.
    const mobile = 'Mozilla/5.0 (iPad; CPU OS 27_3 like Mac OS X) AppleWebKit/605.1.15';
    expect(pad(`${mobile} Version/27.3 Mobile/15E148 Safari/604.1`)).toBe('ipad');
    expect(pad(`${mobile} CriOS/140.0 Mobile/15E148 Safari/604.1`)).toBeNull();
    const phone = mobile.replace('iPad; CPU', 'iPhone; CPU iPhone');
    expect(pad(`${phone} Version/27.3 Mobile/15E148 Safari/604.1`)).toBe('iphone');
    expect(pad(`${phone} Version/27.3 Mobile/15E148 Safari/604.1`, true)).toBeNull();
  });

  it('is its own window as an app of the browser and as an icon on an iPad', () => {
    const win = (matches: boolean) => ({
      matchMedia: () => ({ matches }) as unknown as MediaQueryList,
    });
    expect(inOwnWindow(win(true), { maxTouchPoints: 0 })).toBe(true);
    expect(inOwnWindow(win(false), { maxTouchPoints: 0 })).toBe(false);
    expect(inOwnWindow(win(false), { maxTouchPoints: 5, standalone: false })).toBe(false);
    expect(inOwnWindow(win(false), { maxTouchPoints: 5, standalone: true })).toBe(true);
  });
});
