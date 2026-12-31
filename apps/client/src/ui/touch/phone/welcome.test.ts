import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindPhoneMode } from '../../../input/phone-mode';
import { isTablet } from '../../../desktop/client-system';
import { find, findAll, installFakeDocument, type FakeElement } from '../../admin/test-dom';
import type { Screen } from '../../dom';
import { escapeAction } from '../../escape';
import { createAboutPanel } from '../../about-panel';
import { gameAddress, sendLink } from './send-link';
import { phoneAdvice, PHONE_WELCOME_KEY, welcomePhone } from './welcome';

const DEVICES = {
  iphone: ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148', 5, 440, 956],
  android: ['Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/143.0.0.0 Mobile', 5, 360, 800],
  ipad: ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15', 5, 1032, 1376], // prettier-ignore
  'ipad mini': ['Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) Mobile/15E148', 5, 744, 1133],
  'android tablet': ['Mozilla/5.0 (Linux; Android 16; SM-X710) Chrome/143.0.0.0', 5, 753, 1205],
  'touch notebook': ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0', 10, 1280, 720],
  mac: ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/143.0.0.0', 0, 1512, 982],
  'desktop app': ['Mozilla/5.0 (Macintosh) RonnAge/1.0.0 Electron/39', 0, 1512, 982],
} as const;

function hold(name: keyof typeof DEVICES) {
  const [userAgent, maxTouchPoints, width, height] = DEVICES[name];
  bindPhoneMode({ classList: { toggle: () => true } } as unknown as HTMLElement, {
    handheld: isTablet({ userAgent, maxTouchPoints }),
    screen: { width, height },
    search: '',
  });
}

const memory = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
};
const t = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key);

function shell() {
  const shown: Screen[] = [];
  return {
    shown,
    t,
    hud: { show: (screen: Screen) => void shown.push(screen) } as never,
    navigate: vi.fn(() => 1),
    showTitle: vi.fn(),
  };
}
const byId = (id: string) => (element: FakeElement) => element.getAttribute('data-testid') === id;
const settled = () => new Promise((done) => setTimeout(done));

beforeEach(() => {
  installFakeDocument();
  vi.stubGlobal('window', { location: { origin: 'https://game.test' }, navigator: {} });
});
afterEach(() => {
  bindPhoneMode({ classList: { toggle: () => true } } as unknown as HTMLElement, {
    handheld: false,
    screen: { width: 0, height: 0 },
    search: '',
  });
  vi.unstubAllGlobals();
});

describe('the welcome of a phone', () => {
  it.each(['iphone', 'android'] as const)('%s: once, until the player goes on', (device) => {
    hold(device);
    const [storage, host, next] = [memory(), shell(), vi.fn()];
    welcomePhone(host, storage, next);
    expect(host.navigate).toHaveBeenCalledWith('phone_welcome');
    expect(next).not.toHaveBeenCalled();
    const screen = host.shown[0]?.element as unknown as FakeElement;
    for (const key of ['ui.phone.best', 'ui.phone.best_text', 'ui.phone.send_link'])
      expect(screen.textContent).toContain(key);

    // Back to the title is not an answer: it is said again.
    find(screen, (element) => element.textContent === 'ui.lobby.back_to_title').click();
    expect(host.showTitle).toHaveBeenCalledTimes(1);
    expect(storage.kept.size).toBe(0);

    const here = find(screen, byId('phone-play-here'));
    // What a reader hears first is the button with the focus: it has to say why it is there.
    expect(here.getAttribute('data-autofocus')).toBe('');
    expect(here.getAttribute('aria-describedby')).toBe('phone-best phone-best-text');
    here.click();
    expect(next).toHaveBeenCalledTimes(1);
    expect([...storage.kept.keys()]).toEqual([PHONE_WELCOME_KEY]);
    welcomePhone(host, storage, next);
    expect(host.shown).toHaveLength(1);
    expect(next).toHaveBeenCalledTimes(2);
  });

  it.each(['ipad', 'ipad mini', 'android tablet', 'touch notebook', 'mac', 'desktop app'] as const)(
    '%s never sees it, nor the word in „O hře“',
    (device) => {
      hold(device);
      const [host, next] = [shell(), vi.fn()];
      welcomePhone(host, memory(), next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(host.navigate).not.toHaveBeenCalled();
      expect(phoneAdvice(t)).toBeNull();
    },
  );

  it('works where the browser keeps nothing, and Esc leads back', () => {
    hold('iphone');
    const [host, next] = [shell(), vi.fn()];
    welcomePhone(host, null, next);
    find(host.shown[0]?.element as unknown as FakeElement, byId('phone-play-here')).click();
    expect(next).toHaveBeenCalledTimes(1);
    const state = { overlayOpen: false, menuOpen: false, parts: [], hasTarget: false };
    expect(escapeAction({ ...state, screen: 'phone_welcome' })).toBe('back_to_title');
  });

  it('is in „O hře“ again', () => {
    hold('android');
    const { element } = createAboutPanel({
      t,
      version: '1',
      phoneAdvice: phoneAdvice(t),
      close: () => undefined,
    });
    const panel = element as unknown as FakeElement;
    expect(findAll(panel, byId('phone-advice'))).toHaveLength(1);
    expect(panel.textContent).toContain('ui.phone.best');
  });
});

describe('the link for the computer', () => {
  const data = { title: 'RonnAge', url: 'https://game.test/' };
  const refuse = (name: string) => () => Promise.reject(Object.assign(new Error(name), { name }));
  const clipboard = () => ({ writeText: vi.fn(() => Promise.resolve()) });

  it('is where the game begins, whatever page is open', () => {
    expect(gameAddress({ origin: 'https://game.test' }, '/')).toBe('https://game.test/');
    expect(gameAddress({ origin: 'https://game.test' }, '/hra/')).toBe('https://game.test/hra/');
  });

  it('goes through the sheet of the system, and a closed sheet is no failure', async () => {
    const [share, copy] = [vi.fn(() => Promise.resolve()), clipboard()];
    await expect(sendLink({ navigator: { share, clipboard: copy } }, data)).resolves.toBe('shared');
    expect(share).toHaveBeenCalledWith(data);
    const closed = { share: refuse('AbortError'), clipboard: copy };
    await expect(sendLink({ navigator: closed }, data)).resolves.toBe('closed');
    expect(copy.writeText).not.toHaveBeenCalled();
  });

  it('is copied where nothing can be shared, and says so when that fails, too', async () => {
    const copy = clipboard();
    await expect(sendLink({ navigator: { clipboard: copy } }, data)).resolves.toBe('copied');
    expect(copy.writeText).toHaveBeenCalledWith(data.url);
    const broken = { share: refuse('NotAllowedError'), clipboard: copy };
    await expect(sendLink({ navigator: broken }, data)).resolves.toBe('copied');
    await expect(sendLink({ navigator: {} }, data)).resolves.toBe('failed');
    const refused = { clipboard: { writeText: refuse('NotAllowedError') } };
    await expect(sendLink({ navigator: refused }, data)).resolves.toBe('failed');
  });

  it('answers under the button: the address to read when nothing worked', async () => {
    hold('iphone');
    const advice = phoneAdvice(t) as unknown as FakeElement;
    const answer = find(advice, byId('phone-link-answer'));
    expect(answer.getAttribute('role')).toBe('status');
    find(advice, byId('phone-send-link')).click();
    await settled();
    expect(answer.textContent).toBe('ui.phone.link_failed {"address":"game.test"}');
  });
});
