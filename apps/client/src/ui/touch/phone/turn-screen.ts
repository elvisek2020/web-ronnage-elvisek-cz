/**
 * Turns the page of a phone on its side where the browser allows it: an installed game at once, Chrome and Firefox on Android only while the page
 * fills the screen, Safari never. Has to be called soon after a tap. Every refusal is silent.
 */
export interface TurnPage {
  readonly document: Pick<Document, 'fullscreenElement' | 'exitFullscreen'> & {
    readonly documentElement: Partial<Pick<HTMLElement, 'requestFullscreen'>>;
  };
  readonly screen: {
    readonly orientation?: {
      lock?(orientation: 'landscape'): Promise<void>;
      unlock?(): void;
    };
  };
}

export interface ScreenTurner {
  /** The browser knows how to; it still may refuse. False for good once it said that this device cannot. */
  readonly able: boolean;
  /** True = the page lies on its side and stays so. */
  turn(): Promise<boolean>;
  /** The phone turns freely again, and a full screen that was only for this ends. */
  release(): void;
}

export function createScreenTurner(page: TurnPage): ScreenTurner {
  const { document: doc } = page;
  const { orientation } = page.screen;
  /** The world is there: an answer that comes after its end must not turn the lobby. */
  let wanted = false;
  let filledByUs = false;
  let able = typeof orientation?.lock === 'function';

  const lock = async (): Promise<'ok' | 'refused' | 'never'> => {
    try {
      await orientation?.lock?.('landscape');
      return 'ok';
    } catch (error) {
      // A computer that plays a phone (`?phone=1`): full screen would not help either.
      if ((error as { name?: string } | null)?.name !== 'NotSupportedError') return 'refused';
      able = false;
      return 'never';
    }
  };
  const free = () => {
    try {
      orientation?.unlock?.();
    } catch {
      // Nothing was held.
    }
    if (filledByUs && doc.fullscreenElement) void doc.exitFullscreen().catch(() => undefined);
    filledByUs = false;
  };

  return {
    get able() {
      return able;
    },
    async turn() {
      if (!able) return false;
      wanted = true;
      let answer = await lock();
      if (answer === 'refused' && wanted && !doc.fullscreenElement) {
        try {
          await doc.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
          filledByUs = Boolean(doc.fullscreenElement);
        } catch {
          return false;
        }
        if (filledByUs) answer = await lock();
      }
      if (answer === 'ok' && wanted) return true;
      free();
      return false;
    },
    release() {
      wanted = false;
      free();
    },
  };
}
