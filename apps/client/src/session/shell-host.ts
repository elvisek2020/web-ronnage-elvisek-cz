/**
 * What the screens outside the world need from the app (`app.ts`), so a group of them can live in a file of its own: `reset-flow.ts`,
 * `guest-flow.ts`. Every way from one screen to another goes through `navigate`; whatever comes back later asks `current` first.
 */
import type { MetaResponse } from '@ronnage/protocol';
import type { ApiClient } from '../api';
import type { Translate } from '../i18n/translator';
import type { FormError } from '../ui/forms';
import type { Hud } from '../ui/hud';
import type { ShellScreen } from '../ui/screen-presentation';
import type { SessionManager } from './session-manager';

export interface ShellHost {
  readonly t: Translate;
  readonly hud: Hud;
  readonly api: ApiClient;
  readonly session: SessionManager;
  /** The last `GET /api/meta`; null = the game did not start yet (`boot` does it again). */
  readonly meta: () => MetaResponse | null;
  readonly boot: () => void;
  /** Leaves the screen of now; the number says later whether this one still stands (`current`). */
  readonly navigate: (screen: ShellScreen) => number;
  readonly current: (nav: number) => boolean;
  /** „Načítám…“ */
  readonly loading: () => void;
  /** The form for login and registration; `email` = what its field holds. */
  readonly showAuth: (
    notice?: FormError | null,
    mode?: 'login' | 'register',
    email?: string,
  ) => void;
  /** Every deliberate end of the session. */
  readonly signOut: () => Promise<void>;
}
