/**
 * The game as an icon on the home screen of an iPad (docs/modules/client-shell.md „Ikona na ploše“). Safari copies its
 * cookies into a new icon, the refresh token with them, and the first of the two that renews it makes the other one a
 * reuse: the server ends the whole family (ADR 0005) and both are signed out. So the icon never uses the copy: until
 * somebody has signed in inside it, it asks for that once. A login starts a family of its own and Safari keeps its one.
 */
import type {
  CredentialsRequest,
  GuestRequest,
  GuestResponse,
  SessionResponse,
} from '@ronnage/protocol';
import { ApiClient, ApiError, type ApiClientOptions } from '../api';

/** Only in the icon: its cookie comes from a login made there. The icon has a local storage of its own, empty at first. */
export const ICON_STORAGE_KEY = 'ronnage.icon.v1';
/** Code of the `ApiError` instead of the first renewal; its text is the notice of the title screen. */
export const ICON_SIGN_IN_CODE = 'icon_sign_in';

export type IconStorage = Pick<Storage, 'getItem' | 'setItem'>;

export class IconApiClient extends ApiClient {
  /** What the storage does not keep holds at least for this page. */
  private signedIn = false;

  constructor(
    private readonly storage: IconStorage,
    options?: ApiClientOptions,
  ) {
    super(options);
  }

  override async login(credentials: CredentialsRequest): Promise<SessionResponse> {
    const session = await super.login(credentials);
    this.ownCookie();
    return session;
  }

  /** G1: a guest of the icon has a cookie of its own like somebody who signed in, otherwise the next start would lose him. */
  override async startGuest(guest: GuestRequest): Promise<GuestResponse> {
    const session = await super.startGuest(guest);
    this.ownCookie();
    return session;
  }

  private ownCookie(): void {
    this.signedIn = true;
    this.storage.setItem(ICON_STORAGE_KEY, '1');
  }

  override refresh(): Promise<SessionResponse> {
    if (this.signedIn || this.storage.getItem(ICON_STORAGE_KEY) !== null) return super.refresh();
    return Promise.reject(new ApiError(0, ICON_SIGN_IN_CODE, 'ui.title.icon_sign_in'));
  }
}

/**
 * `navigator.standalone` is true only in an icon of the home screen. The Dock of a Mac („Přidat do Docku“) probably copies the
 * cookies as well; not measured yet, so it keeps the ordinary client (docs/modules/client-shell.md).
 */
export function createApiClient(
  client: { readonly standalone?: unknown; readonly maxTouchPoints: number },
  storage: IconStorage,
): ApiClient {
  return client.standalone === true && client.maxTouchPoints > 0
    ? new IconApiClient(storage)
    : new ApiClient();
}
