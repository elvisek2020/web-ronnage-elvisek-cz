import { afterEach, expect, it, vi } from 'vitest';
import { byTag, find, findAll, installFakeDocument, type FakeElement } from '../../admin/test-dom';
import { FULL_PAGE_OFFER_MS, offerFullPage } from './full-page';
import { bindPhoneMode } from '../../../input/phone-mode';
import { createOutdatedScreen, reloadOnPhone } from '../../screens/message-screen';
import { createScreenTurner, type TurnPage } from './turn-screen';
import { isUpright } from './turn-sign';

const IPHONE = { width: 440, height: 956 };
const IPAD = { width: 1032, height: 1376 };
const portrait = 'portrait-primary';
const landscape = 'landscape-primary';

it.each([
  ['an iPhone upright', portrait, 440, IPHONE, true],
  ['an iPhone on its side: its screen stays upright in numbers', landscape, 956, IPHONE, false],
  ['an iPhone just turned, Safari still tells the old orientation', portrait, 956, IPHONE, false],
  ['Android upright', portrait, 360, { width: 360, height: 800 }, true],
  ['Android on its side', landscape, 800, { width: 800, height: 360 }, false],
  ['half of a divided screen on its side', landscape, 390, { width: 800, height: 360 }, false],
  ['an iPad upright', portrait, 1032, IPAD, true],
  ['a third of an upright iPad', portrait, 375, IPAD, true],
  ['an iPad on its side', landscape, 1376, IPAD, false],
  ['half of an iPad on its side: turning it would help nobody', landscape, 678, IPAD, false],
  ['a browser that does not tell, upright', null, 375, { width: 375, height: 812 }, true],
  ['a browser that does not tell, on its side', null, 812, { width: 375, height: 812 }, false],
])('%s', (_what, orientation, width, screen, upright) => {
  expect(isUpright({ orientation, width, screen })).toBe(upright);
});

const refusal = (name: string) => Object.assign(new Error(name), { name });

/** `needsFull`: Chrome on Android, `never`: a computer, `free`: the installed game. */
function phone(kind: 'needsFull' | 'never' | 'free', fullscreenAllowed = true) {
  const doc = {
    fullscreenElement: null as Element | null,
    exitFullscreen: vi.fn(() => {
      doc.fullscreenElement = null;
      return Promise.resolve();
    }),
    documentElement: {
      requestFullscreen: vi.fn(() => {
        if (!fullscreenAllowed) return Promise.reject(refusal('TypeError'));
        doc.fullscreenElement = {} as Element;
        return Promise.resolve();
      }),
    },
  };
  const orientation = {
    lock: vi.fn(() => {
      if (kind === 'never') return Promise.reject(refusal('NotSupportedError'));
      if (kind === 'needsFull' && !doc.fullscreenElement)
        return Promise.reject(refusal('SecurityError'));
      return Promise.resolve();
    }),
    unlock: vi.fn(),
  };
  const page: TurnPage = { document: doc, screen: { orientation } };
  return { doc, orientation, turner: createScreenTurner(page) };
}

it('Safari cannot turn a page: nothing is tried', async () => {
  const requestFullscreen = vi.fn(() => Promise.resolve());
  const turner = createScreenTurner({
    document: {
      fullscreenElement: null,
      exitFullscreen: () => Promise.resolve(),
      documentElement: { requestFullscreen },
    },
    screen: { orientation: {} },
  });
  expect(turner.able).toBe(false);
  await expect(turner.turn()).resolves.toBe(false);
  turner.release();
  expect(requestFullscreen).not.toHaveBeenCalled();
});

it('Android turns in full screen, and leaving the world gives both back', async () => {
  const { doc, orientation, turner } = phone('needsFull');
  await expect(turner.turn()).resolves.toBe(true);
  expect(doc.fullscreenElement).not.toBeNull();
  turner.release();
  expect(orientation.unlock).toHaveBeenCalled();
  expect(doc.fullscreenElement).toBeNull();
});

it('a full screen the player chose stays', async () => {
  const { doc, turner } = phone('needsFull');
  doc.fullscreenElement = {} as Element;
  await expect(turner.turn()).resolves.toBe(true);
  turner.release();
  expect(doc.exitFullscreen).not.toHaveBeenCalled();
});

it('the installed game and a computer need no full screen', async () => {
  const installed = phone('free');
  await expect(installed.turner.turn()).resolves.toBe(true);
  expect(installed.doc.documentElement.requestFullscreen).not.toHaveBeenCalled();
  const computer = phone('never');
  await expect(computer.turner.turn()).resolves.toBe(false);
  expect(computer.doc.documentElement.requestFullscreen).not.toHaveBeenCalled();
  // It said that it cannot: „Otočit“ would be a button that does nothing.
  expect(computer.turner.able).toBe(false);
  expect(installed.turner.able).toBe(true);
});

it('a refused full screen is silent', async () => {
  await expect(phone('needsFull', false).turner.turn()).resolves.toBe(false);
});

it('an answer after the end of the world does not hold the lobby on its side', async () => {
  const { doc, orientation, turner } = phone('needsFull');
  const turned = turner.turn();
  turner.release();
  await expect(turned).resolves.toBe(false);
  expect(doc.fullscreenElement).toBeNull();
  expect(orientation.lock).toHaveBeenCalledTimes(1);
});

afterEach(() => {
  beAPhone(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('Android: one tap back to the full screen, for a while after it ended and only in the world', () => {
  vi.useFakeTimers();
  installFakeDocument();
  const heard = new Map<string, () => void>();
  const page = Object.assign(document, {
    fullscreenElement: null as object | null,
    addEventListener: (type: string, listener: () => void) => void heard.set(type, listener),
  });
  let hidden = false;
  Object.defineProperty(page, 'hidden', { configurable: true, get: () => hidden });
  const fill = (element: object | null) => {
    Object.assign(page, { fullscreenElement: element });
    heard.get('fullscreenchange')?.();
  };
  const hud = document.createElement('div') as unknown as FakeElement;
  const turner = { able: true, turn: vi.fn(() => Promise.resolve(true)) };
  const offer = offerFullPage(hud as unknown as HTMLElement, (key) => key, turner);
  const shown = () => findAll(hud, byTag('button'));

  offer.world(true);
  expect(shown()).toHaveLength(0);
  fill({});
  fill(null);
  expect(shown()).toHaveLength(1);
  find(hud, byTag('button')).click();
  expect(turner.turn).toHaveBeenCalledTimes(1);
  expect(shown()).toHaveLength(0);

  // Ended by a call: it waits until somebody looks again.
  fill({});
  hidden = true;
  fill(null);
  vi.advanceTimersByTime(FULL_PAGE_OFFER_MS * 3);
  hidden = false;
  heard.get('visibilitychange')?.();
  expect(shown()).toHaveLength(1);
  vi.advanceTimersByTime(FULL_PAGE_OFFER_MS);
  expect(shown()).toHaveLength(0);

  // Leaving the world ends the full screen by itself.
  fill({});
  offer.world(false);
  fill(null);
  expect(shown()).toHaveLength(0);
});

const beAPhone = (on: boolean) =>
  bindPhoneMode({ classList: { toggle: () => on } } as unknown as HTMLElement, {
    handheld: on,
    screen: IPHONE,
    search: '',
  });

it('a page that is out of date loads itself again only when its button is pressed, and only a phone has it', () => {
  installFakeDocument();
  // The logo asks whether its picture is there.
  vi.stubGlobal('Image', class extends EventTarget {});
  const reload = vi.fn();
  vi.stubGlobal('window', { location: { reload } });
  const make = () => createOutdatedScreen((key) => key).element as unknown as FakeElement;
  // A tablet and a computer keep the words they had: the browser has its own button.
  expect(findAll(make(), byTag('button'))).toHaveLength(0);
  expect(reloadOnPhone()).toEqual({});
  beAPhone(true);
  const screen = make();
  expect(reloadOnPhone()).toHaveProperty('reload');
  expect(findAll(screen, byTag('button'))).toHaveLength(1);
  expect(reload).not.toHaveBeenCalled();
  find(screen, byTag('button')).click();
  expect(reload).toHaveBeenCalledTimes(1);
});
