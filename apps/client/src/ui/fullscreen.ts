/**
 * M4.16 (docs/milestones/M4.16.md §8, rules measured in docs/modules/desktop.md): full screen as a switch in
 * the settings. Nothing is stored, the switch shows what is: the page can be full screen itself, or the
 * window it lives in (`F11`, the menu of the desktop app), which the browser does not tell.
 */
import { isPad, type ClientSystem } from '../desktop/client-system';

export type FullscreenResult = 'ok' | 'failed' | 'unavailable';

export interface Fullscreen {
  readonly on: boolean;
  /** What fills the screen: this page, or the window around it (then `Esc` does nothing). */
  readonly fills: 'page' | 'window' | null;
  /** The desktop app: the switch also ends the full screen of its window. */
  readonly shell: boolean;
  /** Key of the system for a full-screen window (macOS often keeps `F11` for itself). */
  readonly windowKey: string;
  /** The browser lets a page fill the screen. */
  readonly supported: boolean;
  /** `Esc` stays a key of the game in full screen (Keyboard Lock; Safari and Firefox have none). */
  readonly keepsEscape: boolean;
  /** Has to be called from a click or a key press. */
  set(on: boolean): Promise<FullscreenResult>;
  onChange(listener: () => void): () => void;
}

/** What it needs of the browser (tests pass a fake). */
export interface FullscreenPage {
  document: Pick<
    Document,
    'fullscreenElement' | 'fullscreenEnabled' | 'exitFullscreen' | 'addEventListener'
  > & { documentElement: Pick<HTMLElement, 'requestFullscreen'> };
  window: Pick<Window, 'innerWidth' | 'innerHeight' | 'addEventListener'> & {
    screen: Pick<Screen, 'width' | 'height'>;
  };
  /** `navigator.keyboard`; undefined where it does not exist. */
  keyboard?: { lock?(codes: string[]): Promise<void> } | undefined;
  /** The desktop app ends the full screen of its window with that of the page. */
  shell: boolean;
  mac: boolean;
}

export function createFullscreen(page: FullscreenPage): Fullscreen {
  const { document: doc, window: win, keyboard } = page;
  const supported =
    doc.fullscreenEnabled !== false && typeof doc.documentElement.requestFullscreen === 'function';
  let refusedLock = false;
  const pageFills = () => (doc.fullscreenElement ?? null) !== null;
  const windowFills = () =>
    win.innerWidth === win.screen.width && win.innerHeight === win.screen.height;

  async function enter(): Promise<void> {
    await doc.documentElement.requestFullscreen();
    try {
      await keyboard?.lock?.(['Escape']);
      refusedLock = false;
    } catch {
      refusedLock = true;
    }
  }

  const listeners = new Set<() => void>();
  const fills = () => (pageFills() ? 'page' : windowFills() ? 'window' : null);
  let last = fills();
  const check = () => {
    const now = fills();
    if (now === last) return;
    last = now;
    for (const listener of [...listeners]) listener();
  };
  doc.addEventListener('fullscreenchange', check);
  win.addEventListener('resize', check);

  return {
    get on() {
      return fills() !== null;
    },
    get fills() {
      return fills();
    },
    shell: page.shell,
    windowKey: page.mac ? 'Ctrl+Cmd+F' : 'F11',
    supported,
    get keepsEscape() {
      return typeof keyboard?.lock === 'function' && !refusedLock;
    },
    async set(on) {
      if (!supported) return 'unavailable';
      try {
        if (on) {
          if (!pageFills()) await enter();
        } else if (pageFills()) await doc.exitFullscreen();
        else if (windowFills()) {
          if (!page.shell) return 'unavailable';
          await doc.documentElement.requestFullscreen();
          await doc.exitFullscreen();
        }
        return 'ok';
      } catch {
        return 'failed';
      }
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type InstallHint = 'safari' | 'chromium' | 'ipad' | 'iphone';

/**
 * The page has a window of its own: an app of the browser, or the icon on the home screen of an iPad, which says
 * `fullscreen` there (docs/modules/client-shell.md „Ikona na ploše“).
 */
export const inOwnWindow = (
  win: Pick<Window, 'matchMedia'>,
  client: { readonly standalone?: unknown; readonly maxTouchPoints: number },
): boolean =>
  win.matchMedia('(display-mode: standalone)').matches ||
  (client.maxTouchPoints > 0 && client.standalone === true);

/** How this browser puts the game into its own window; null = it cannot, or the game is in one already. */
export function installHint(
  client: ClientSystem,
  device: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>,
  ownWindow: boolean,
): InstallHint | null {
  if (ownWindow) return null;
  const { userAgent } = device;
  const safari = /\bVersion\/[\d.]+ (?:Mobile\/\w+ )?Safari\//.test(userAgent);
  // M6.7: only Safari, the menus of the other browsers are different.
  // Its steps on an iPhone are others, and what it brings is more: without the bars the page is a third higher.
  if (isPad(device)) {
    if (!safari) return null;
    return /iPhone|iPod/.test(userAgent) ? 'iphone' : 'ipad';
  }
  if (client.kind !== 'browser') return null;
  if (/\b(?:OPR|Firefox)\//.test(userAgent)) return null;
  if (/\bChrome\//.test(userAgent)) return 'chromium';
  return client.system === 'mac' && safari ? 'safari' : null;
}
