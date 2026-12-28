/**
 * Playing as a guest (G1, ADR 0098, docs/modules/client-guest.md): „Jak chceš hrát?“, the first character without a name, the way to an
 * account and the questions a guest is asked. A guest is an ordinary signed-in account, so everything else is the game of a player.
 *
 * His key is only the cookie of this browser. Two rules follow: nothing but his own button signs him out, and before a request that
 * would put another key in its place he is asked.
 */
import type { AccountView, CharacterSummary, CredentialsRequest } from '@ronnage/protocol';
import { ApiError, isApiError } from '../api';
import type { MessageParams } from '../i18n/translator';
import type { FormError } from '../ui/forms';
import { openLogoutDialog } from '../ui/logout-dialog';
import { askQuestion } from '../ui/question-dialog';
import {
  createCharactersScreen,
  type CharactersScreenOptions,
} from '../ui/screens/characters-screen';
import { prefetchFirstPerson } from '../render/assets/preload';
import { defaultSelection } from '../ui/appearance-model';
import { openingClassOf } from '../ui/lobby/people';
import { probeArt } from '../ui/backdrop';
import { createEntryScreen } from '../ui/screens/entry-screen';
import { openNameCharacterDialog } from '../ui/screens/name-character-dialog';
import '../ui/screens/guest.css';
import { createVerifyScreen } from '../ui/screens/verify-screen';
import { MAX_COUNTDOWN_S } from '../ui/verify-model';
import { ICON_SIGN_IN_CODE } from './icon-sign-in';
import type { ShellHost } from './shell-host';

/** A line of the lobby (`CharactersScreenOptions.statusMessage`). */
export interface StatusLine {
  key: string;
  params?: MessageParams;
}
/** „Hotovo, postava už patří k tvému účtu.“ */
export const TURNED: StatusLine = { key: 'ui.guest.turned' };

export interface GuestHost extends ShellHost {
  readonly showTitle: (notice?: FormError | null) => void;
  /** The lobby, with a line on top. */
  readonly showLobby: (status?: StatusLine | null) => void;
  /** Into the world, not from the lobby; `first` = the only character of an account that was made a moment ago. */
  readonly enter: (character: CharacterSummary, first?: boolean) => void;
  /** Signs out for good, back to the title. */
  readonly logout: () => void;
  /** What the lobby shows its figure with. */
  readonly lobby: () => Pick<CharactersScreenOptions, 'settings' | 'items' | 'onShown'>;
}

const codeOf = (error: unknown) => (isApiError(error) ? error.code : null);

/** Seconds to wait after a 429 that says so. */
function waitOf(error: unknown): number | null {
  const seconds =
    codeOf(error) === 'rate_limited' && isApiError(error) && error.params?.retryAfterS;
  return typeof seconds === 'number' ? seconds : null;
}
const longWait = (error: unknown) => (waitOf(error) ?? 0) > MAX_COUNTDOWN_S;

/** What somebody reads whose session ended by itself: a guest has nothing to sign in with again. */
export function lostNotice(notice: FormError, account: AccountView | null): FormError {
  if (account?.guest !== true) return notice;
  return ['error.session_expired', 'error.unauthorized'].includes(notice.i18nKey)
    ? { i18nKey: 'ui.guest.lost' }
    : notice;
}

export class GuestFlow {
  /** The character of the guest as the server last said it. */
  private known: { accountId: string; character: CharacterSummary } | null = null;
  /** The address he asked for last on this page, and until when no further mail may go (epoch ms). */
  private asked = '';
  private mailsRestUntilMs = 0;

  constructor(private readonly shell: GuestHost) {}

  /** The one who is signed in now is a guest. */
  get playing(): boolean {
    return this.shell.session.account?.guest === true;
  }

  // --- who he is -----------------------------------------------------------------------------------------------------

  /** The lobby has a fresh list. */
  remember(characters: readonly CharacterSummary[]): void {
    const { account } = this.shell.session;
    const [character] = characters;
    if (account && character) this.known = { accountId: account.id, character };
  }

  /** His character; with `fresh` the server is asked even when it is known (the level). Rejects when nobody knows. */
  private async character(fresh = false): Promise<CharacterSummary | null> {
    const { session, api } = this.shell;
    const known = () =>
      this.known?.accountId === session.account?.id ? (this.known?.character ?? null) : null;
    const before = known();
    if (before && !fresh) return before;
    try {
      this.remember(
        (await session.withAccessToken((token) => api.listCharacters(token))).characters,
      );
    } catch (error) {
      if (!before) throw error;
    }
    return known();
  }

  /**
   * The link may be opened in any browser, so this tab does not hear of it: asks who he is now. True = he has an account since. Without
   * an answer nothing changes.
   */
  async recheck(): Promise<boolean> {
    return this.playing && this.turned().catch(() => false);
  }

  private async turned(): Promise<boolean> {
    const { session, api } = this.shell;
    const { account } = await session.withAccessToken((token) => api.me(token));
    session.updateAccount(account);
    return !this.playing;
  }

  /** For the title screen: „Hraješ jako …“; `turned` = he is a player meanwhile. Never rejects. */
  async titleName(turned: () => void): Promise<string | null> {
    if (await this.recheck()) {
      turned();
      return null;
    }
    return (await this.character().catch(() => null))?.name ?? null;
  }

  // --- the way in ----------------------------------------------------------------------------------------------------

  /** „Hrát“ of somebody who is not signed in. A server without guests has only the form. */
  showEntry(notice: FormError | null = null): void {
    const { shell } = this;
    const door = shell.meta()?.guests;
    if (!door) {
      shell.showAuth(notice);
      return;
    }
    shell.navigate('entry');
    shell.hud.show(
      createEntryScreen({
        t: shell.t,
        open: door.open,
        notice,
        guest: () => this.showNew(),
        login: () => shell.showAuth(),
        register: () => shell.showAuth(null, 'register'),
        back: () => shell.showTitle(),
      }),
    );
    if (door.open) this.prefetchPerson();
  }

  /** Whoever chooses to play as a guest finds somebody on the stage already. */
  private prefetchPerson(): void {
    const meta = this.shell.meta();
    const settings = this.shell.lobby().settings?.get();
    const classId = meta && openingClassOf(meta.classes);
    // The painting before the person: nobody stands in the dark.
    void probeArt('lobby');
    void probeArt('lobbyRunes');
    if (!meta || !settings || !classId) return;
    prefetchFirstPerson(settings, { classId, appearance: defaultSelection(meta, classId) });
  }

  /** Class and look; one press more and he is in the world. */
  private showNew(): void {
    const { shell } = this;
    const meta = shell.meta();
    if (!meta) {
      shell.boot();
      return;
    }
    const nav = shell.navigate('guest_new');
    shell.hud.show(
      createCharactersScreen({
        ...shell.lobby(),
        t: shell.t,
        meta,
        characters: [],
        maxCharacters: 1,
        guest: { back: () => this.showEntry() },
        enter: () => undefined,
        create: async (_name, classId, appearance) => {
          if (await this.signedInMeanwhile()) {
            if (shell.current(nav)) shell.showLobby();
            return;
          }
          const character = await this.start(classId, appearance);
          if (shell.current(nav)) shell.enter(character, true);
        },
      }),
    );
  }

  /**
   * Before a login or a registration in a tab that knows of nobody: a guest may have started in another one since, and the cookie of a
   * new session would take the place of his key. True = there is one, and this tab is his now.
   */
  async isHere(): Promise<boolean> {
    if (this.shell.meta()?.guests && !this.shell.session.isAuthenticated) {
      await this.signedInMeanwhile();
    }
    return this.playing;
  }

  /** Another tab signed in since this page asked: a new guest would take the place of its cookie. */
  private async signedInMeanwhile(): Promise<boolean> {
    try {
      return await this.shell.session.restore();
    } catch (error) {
      // The icon of an iPad has nobody yet; that is no reason to wait.
      if (codeOf(error) === ICON_SIGN_IN_CODE) return false;
      throw error;
    }
  }

  private async start(
    classId: string,
    appearance?: Readonly<Record<string, string>>,
  ): Promise<CharacterSummary> {
    const { session, meta } = this.shell;
    try {
      const character = await session.startGuest({
        classId,
        ...(appearance ? { appearance: { ...appearance } } : {}),
      });
      this.remember([character]);
      this.restMails(0); // whoever asked in this tab before was somebody else
      return character;
    } catch (error) {
      // His address has had its guests for today: he did nothing too often, and an account lets him in at once.
      if (longWait(error)) throw new ApiError(429, 'guest_limit', 'error.guest_limit');
      if (codeOf(error) !== 'guest_closed') throw error;
      // The way back shows it as well. „Postava počká“ is for somebody who has one.
      const door = meta()?.guests;
      if (door) door.open = false;
      throw new ApiError(403, 'guest_closed', 'ui.entry.closed');
    }
  }

  // --- the way to an account -----------------------------------------------------------------------------------------

  /** „Založit účet“ from the title, the lobby and the game menu: the form, or the screen of the link that is on its way. */
  async showAccount(): Promise<void> {
    const { shell } = this;
    const nav = shell.navigate('auth');
    shell.loading();
    const turned = await this.recheck();
    // The form says his name; without it the note is missing and nothing else.
    if (!turned) await this.character().catch(() => null);
    if (!shell.current(nav)) return;
    if (turned) shell.showLobby(TURNED);
    else if (shell.session.account?.pendingEmail) this.showVerify();
    else shell.showAuth(null, 'register');
  }

  /** What the form says to a guest above its fields; null = nobody is one. */
  get formNote(): { note: string | null } | null {
    if (!this.playing) return null;
    const { known, shell } = this;
    const name = known?.accountId === shell.session.account?.id ? known?.character.name : null;
    return { note: name ? shell.t('ui.guest.register_note', { name }) : null };
  }

  /** The form „Založit účet“. True = a guest asked for it, also one who began in another tab; else a new account is signed in. */
  async register(credentials: CredentialsRequest): Promise<boolean> {
    const isGuest = await this.isHere();
    if (isGuest) await this.ask(credentials);
    else await this.shell.session.register(credentials);
    return isGuest;
  }

  /** Nothing of the guest changes until the link is opened. */
  private async ask(credentials: CredentialsRequest): Promise<void> {
    const { session, api } = this.shell;
    this.asked = credentials.email;
    try {
      const { account } = await session.withAccessToken((token) =>
        api.askForAccount(token, credentials),
      );
      session.updateAccount(account);
      this.mailWent();
    } catch (error) {
      // An older link was opened meanwhile.
      if (codeOf(error) !== 'not_a_guest' || !(await this.recheck())) throw this.mailError(error);
    }
  }

  private mailWent(): void {
    this.restMails(this.shell.meta()?.emailVerification.resendCooldownS ?? 0);
  }

  private restMails(seconds: number): void {
    this.mailsRestUntilMs = Date.now() + seconds * 1000;
  }

  /** A refused mail in words that say how long it takes. */
  private mailError(error: unknown): unknown {
    const waitS = waitOf(error);
    if (waitS === null) return error;
    if (waitS <= MAX_COUNTDOWN_S) {
      const seconds = Math.ceil(waitS);
      this.restMails(seconds);
      return new ApiError(429, 'rate_limited', 'ui.guest.mail_wait', {
        seconds,
        retryAfterS: seconds,
      });
    }
    const hours = Math.ceil(waitS / 3600);
    return new ApiError(429, 'rate_limited', 'ui.guest.mail_limit', { hours });
  }

  /** After `ask`. */
  showAsked(): void {
    // A server that checks no address makes him a player at once.
    if (!this.playing) this.shell.showLobby(TURNED);
    else this.showVerify();
  }

  /** „Potvrď e-mail“ of a guest: nothing waits for it. */
  private showVerify(): void {
    const { shell } = this;
    const { session, api } = shell;
    const meta = shell.meta();
    if (!meta) {
      shell.boot();
      return;
    }
    const nav = shell.navigate('verify');
    const email = session.account?.pendingEmail ?? this.asked;
    const form = (notice: FormError | null = null) => shell.showAuth(notice, 'register', email);
    shell.hud.show(
      createVerifyScreen({
        t: shell.t,
        email,
        linkTtlS: meta.emailVerification.linkTtlS,
        resendCooldownS: meta.emailVerification.resendCooldownS,
        // Also when he comes back to this screen within the minute.
        initialCooldownS: Math.max(0, Math.ceil((this.mailsRestUntilMs - Date.now()) / 1000)),
        resend: async () => {
          try {
            await session.withAccessToken((token) => api.resendVerification(token));
            this.mailWent();
          } catch (error) {
            // The link ran out: the server does not know the address any more.
            if (codeOf(error) !== 'verification_token_expired' || !shell.current(nav)) {
              throw this.mailError(error);
            }
            form({ i18nKey: 'ui.guest.link_expired' });
          }
        },
        check: async () => {
          if (!(await this.turned())) return false;
          if (shell.current(nav)) shell.showLobby(TURNED);
          return true;
        },
        logout: () => this.askLogout(),
        guest: { play: () => shell.showLobby(), change: () => form() },
      }),
    );
  }

  /** The own name before he enters: a character with a given one never writes. */
  askName(character: CharacterSummary): void {
    const { shell } = this;
    const { session, api, hud } = shell;
    const meta = shell.meta();
    if (!meta) return;
    openNameCharacterDialog({
      t: shell.t,
      overlays: hud.overlays,
      meta,
      character,
      save: async (name) => {
        try {
          const { character: named } = await session.withAccessToken((token) =>
            api.nameCharacter(token, character.id, name),
          );
          shell.enter(named);
        } catch (error) {
          // Named in another tab: the list says how.
          if (codeOf(error) !== 'name_already_chosen') throw error;
          shell.showLobby();
        }
      },
    });
  }

  // --- leaving him behind -------------------------------------------------------------------------------------------

  /** Before a login: the character of the guest does not come along. True = go on. */
  async mayLeave(): Promise<boolean> {
    if (!(await this.isHere())) return true;
    const { t, hud } = this.shell;
    const character = await this.character(true);
    if (!character) return true;
    return askQuestion({
      overlays: hud.overlays,
      title: t('ui.guest.login_title'),
      text: t('ui.guest.login_text', { name: character.name, level: character.level }),
      no: t('ui.guest.login_cancel'),
      yes: t('ui.guest.login_confirm'),
      testId: 'guest-login',
      danger: true,
    });
  }

  /** „Odhlásit se“ of a guest is the end of his character: other words, a red button. */
  askLogout(): void {
    const { shell } = this;
    const ask = (character: CharacterSummary | null) =>
      openLogoutDialog({
        t: shell.t,
        overlays: shell.hud.overlays,
        guest: character?.name ?? '',
        confirm: shell.logout,
      });
    void this.character().then(ask, (error: unknown) =>
      shell.showTitle(isApiError(error) ? { i18nKey: error.i18nKey } : null),
    );
  }
}
