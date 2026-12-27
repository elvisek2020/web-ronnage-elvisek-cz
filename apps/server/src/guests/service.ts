/**
 * G1 (ADR 0098, docs/milestones/G1.md): what a guest asks the API for: a character without an account, and later an account for it. HTTP
 * matters (limits per address, cookie, status codes) live in http/guest-routes.ts. An address, a link or a password hash is never logged.
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  AccountView,
  CharacterSummary,
  GuestAccountRequest,
  GuestRequest,
  HttpErrorParams,
} from '@ronnage/protocol';
import { appearanceRulesOf, characterNameKey, guestNamesOf } from '@ronnage/shared';
import type { EmailVerificationService } from '../auth/email-verification';
import type { PasswordHasher } from '../auth/password';
import { generateRefreshToken, hashRefreshToken } from '../auth/refresh';
import { accountView, type IssuedSession } from '../auth/service';
import type { AccessTokenService, AccountRecord, AccountRepository } from '../auth/types';
import { newCharacterStart } from '../characters/new-character';
import { toCharacterSummary } from '../characters/service';
import type { CharacterRepository } from '../characters/types';
import type { RateLimiter } from '../http/rate-limit';
import type { GuestApiDeps } from '../http/types';
import { loggableError, type Logger } from '../logger';
import type { GuestAccountStep, GuestStartResult } from '../metrics/guest-metrics';
import type { ServerMetrics } from '../metrics';
import { guestEmail } from './types';

/** How often a name somebody took at the same moment is replaced by another one. */
const NAME_TRIES = 3;

export interface GuestServiceDeps {
  readonly guests: GuestApiDeps | undefined;
  readonly content: ContentBundle;
  readonly accounts: Pick<AccountRepository, 'findByEmail' | 'findById'>;
  readonly characters: Pick<CharacterRepository, 'listByAccount'>;
  readonly tokens: Pick<AccessTokenService, 'issue'>;
  readonly passwords: Pick<PasswordHasher, 'hash'>;
  readonly links: Pick<EmailVerificationService, 'sendGuestLink'>;
  /** EMAIL_VERIFICATION_REQUIRED; false (development) = the account is one of a player at once. */
  readonly emailRequired: boolean;
  /** EMAIL_RESEND_*, each for an account and for an address: many guests may name the same one. Never scaled. */
  readonly mailLimits: {
    readonly account: MailLimit;
    readonly address: MailLimit;
  };
  readonly refreshTokenTtlS: number;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
}

export interface MailLimit {
  readonly cooldown: RateLimiter;
  readonly daily: RateLimiter;
}

export type StartGuestOutcome =
  | { readonly ok: true; readonly session: IssuedSession; readonly character: CharacterSummary }
  | {
      readonly ok: false;
      readonly error: 'guest_closed' | 'guest_limit' | 'class_unknown' | 'appearance_invalid';
      readonly params?: HttpErrorParams;
      /** Label of `guestStarts{result}`. */
      readonly result: GuestStartResult;
    };

type Limited = { readonly ok: false; readonly error: 'rate_limited'; readonly retryAfterS: number };

export type AskAccountOutcome =
  | { readonly ok: true; readonly account: AccountView }
  | { readonly ok: false; readonly error: 'email_taken' | 'not_a_guest' }
  | Limited;

export type ResendOutcome =
  /** Also for somebody who is a player meanwhile: nothing is missing. */
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'verification_token_expired' }
  | Limited;

export interface GuestService {
  /** `MetaResponse.guests`: null = no guests on this server, `open` = whether a new one may start. */
  meta(): { readonly open: boolean } | null;
  /** `accountView`, for a guest with the address that waits for its link. */
  view(account: AccountRecord): Promise<AccountView>;
  start(request: GuestRequest): Promise<StartGuestOutcome>;
  /** `email` normalised and `password` checked already (`checkCredentials(…, 'register')`). */
  askAccount(accountId: string, request: GuestAccountRequest): Promise<AskAccountOutcome>;
  resend(accountId: string): Promise<ResendOutcome>;
  /** His account is one of a player: the counters that follow it. */
  countTurned(): void;
  /** His address got an account of somebody else. */
  countTaken(): void;
}

type MailRule = readonly [limiter: RateLimiter, key: string, result: 'cooldown' | 'daily_limit'];

/** All limits of one mail or none: null = it may go. */
function hitLimits(
  limits: readonly MailRule[],
): { readonly retryAfterS: number; readonly result: MailRule[2] } | null {
  const counted: MailRule[] = [];
  for (const rule of limits) {
    const [limiter, key, result] = rule;
    const hit = limiter.hit(key);
    if (!hit.ok) {
      for (const [other, otherKey] of counted) other.release(otherKey);
      return { retryAfterS: hit.retryAfterS, result };
    }
    counted.push(rule);
  }
  return null;
}

export function createGuestService(deps: GuestServiceDeps): GuestService {
  const { accounts, content, mailLimits, metrics, now } = deps;
  const rules = content.guests;
  const guests = rules ? deps.guests : undefined;
  const logger = deps.logger.child({ component: 'guests' });
  const givenNames = guestNamesOf(rules);
  const prefixKey = characterNameKey(rules?.names.prefix ?? '');
  const appearanceRules = appearanceRulesOf(content);
  const ttlMs = deps.refreshTokenTtlS * 1000;
  const step = (name: GuestAccountStep) => metrics.guestAccounts.inc({ step: name });

  /** Sends one mail within its limits. `send` false = nothing was sent, and like a failure it uses up nothing. */
  async function limited(
    accountId: string,
    address: string,
    trigger: 'guest' | 'resend',
    send: () => Promise<boolean>,
  ): Promise<{ readonly retryAfterS: number } | 'sent' | 'not_sent'> {
    const { account, address: named } = mailLimits;
    const limits: readonly MailRule[] = [
      [account.cooldown, accountId, 'cooldown'],
      [named.cooldown, address, 'cooldown'],
      [account.daily, accountId, 'daily_limit'],
      [named.daily, address, 'daily_limit'],
    ];
    const count = (result: string) => metrics.verificationSends.inc({ trigger, result });
    const refused = hitLimits(limits);
    if (refused) {
      count(refused.result);
      return { retryAfterS: refused.retryAfterS };
    }
    let sent = false;
    try {
      sent = await send();
      if (sent) count('sent');
      return sent ? 'sent' : 'not_sent';
    } catch (error) {
      count('error');
      throw error;
    } finally {
      if (!sent) for (const [limiter, key] of limits) limiter.release(key);
    }
  }

  /** The link of a guest in a mail that says whose it is. */
  async function mailLink(
    accountId: string,
    store: Parameters<GuestServiceDeps['links']['sendGuestLink']>[2],
  ): Promise<boolean> {
    const [character] = await deps.characters.listByAccount(accountId);
    // The account went away at this moment.
    if (!character) return false;
    return deps.links.sendGuestLink(accountId, character.name, store);
  }

  const service: GuestService = {
    meta() {
      if (!guests || guests.door.max === 0) return null;
      return { open: guests.door.open && guests.perDay > 0 };
    },

    async view(account) {
      const view = accountView(account);
      if (!view.guest || !guests) return view;
      const pendingEmail = await guests.repository.pendingClaim(account.id, new Date(now()));
      return pendingEmail === null ? view : { ...view, pendingEmail };
    },

    async start(request) {
      if (!guests || !rules || !service.meta()?.open) {
        return { ok: false, error: 'guest_closed', result: 'closed' };
      }
      const planned = newCharacterStart(content, request);
      if (!planned.ok) return { ...planned, result: 'invalid' };

      const { repository, perDay } = guests;
      const at = new Date(now());
      // Two requests at the same moment may pass one over: harmless.
      const [kept, today] = await Promise.all([repository.countKept(), repository.countToday(at)]);
      metrics.guestsKept.set(kept);
      if (kept >= rules.kept_max) return { ok: false, error: 'guest_limit', result: 'kept' };
      if (today >= perDay) return { ok: false, error: 'guest_limit', result: 'day' };

      const taken = await repository.takenNames(prefixKey);
      const free = givenNames.all.filter(({ key }) => !taken.has(key));
      for (let attempt = 0; attempt < NAME_TRIES && free.length > 0; attempt++) {
        const [name] = free.splice(randomInt(free.length), 1);
        if (!name) break;
        const refreshToken = generateRefreshToken();
        const created = await repository.create(
          {
            email: guestEmail(randomUUID()),
            character: { ...planned.start, name: name.name, nameKey: name.key },
            session: {
              tokenHash: hashRefreshToken(refreshToken),
              familyId: randomUUID(),
              expiresAt: new Date(at.getTime() + ttlMs),
            },
          },
          at,
        );
        if (!created.ok) continue;
        const { account, character } = created;
        metrics.guestsKept.set(kept + 1);
        logger.info({ accountId: account.id, characterId: character.id }, 'guest started');
        const { token, expiresInS } = await deps.tokens.issue(account.id, account.credentialsEpoch);
        return {
          ok: true,
          session: { accessToken: token, expiresInS, account: accountView(account), refreshToken },
          character: toCharacterSummary(character, appearanceRules, null, givenNames),
        };
      }
      // content:check wants more names than guests are kept, so this is a race lost again and again.
      logger.warn({ free: free.length }, 'no free name for a new guest');
      return { ok: false, error: 'guest_limit', result: 'kept' };
    },

    async askAccount(accountId, { email, password }) {
      const account = await accounts.findById(accountId);
      if (!guests || account?.kind !== 'guest') return { ok: false, error: 'not_a_guest' };
      const { repository } = guests;
      const refused: { error: 'email_taken' | 'not_a_guest' } = { error: 'not_a_guest' };
      /** The claim, or null when somebody has the address: asked before the slow hash, and again by the unique index at the end. */
      const claimOf = async () => {
        if (await accounts.findByEmail(email)) {
          refused.error = 'email_taken';
          return null;
        }
        return { email, passwordHash: await deps.passwords.hash(password) };
      };
      const taken = () => {
        if (refused.error === 'email_taken') service.countTaken();
        return { ok: false, error: refused.error } as const;
      };

      if (!deps.emailRequired) {
        const claim = await claimOf();
        if (!claim) return taken();
        const result = await repository.turn(accountId, claim, new Date(now()));
        if (result !== 'turned') {
          refused.error = result;
          return taken();
        }
        service.countTurned();
        logger.info({ accountId }, 'guest is a player');
        const turned = await accounts.findById(accountId);
        if (!turned) throw new Error('the account of a guest is gone');
        return { ok: true, account: accountView(turned) };
      }

      const outcome = await limited(accountId, email, 'guest', async () => {
        const claim = await claimOf();
        if (!claim) return false;
        return mailLink(accountId, async (link, at) =>
          (await repository.claim(link, claim, at)) === 'ok' ? email : null,
        );
      });
      if (outcome === 'not_sent') return taken();
      if (outcome !== 'sent') return { ok: false, error: 'rate_limited', ...outcome };
      step('asked');
      logger.info({ accountId }, 'guest asked for an account');
      return { ok: true, account: { ...accountView(account), pendingEmail: email } };
    },

    async resend(accountId) {
      const expired = { ok: false, error: 'verification_token_expired' } as const;
      if (!guests) return expired;
      const { repository } = guests;
      const address = await repository.pendingClaim(accountId, new Date(now()));
      if (address === null) return expired;
      let isPlayer = false;
      const outcome = await limited(accountId, address, 'resend', () =>
        mailLink(accountId, async (link, at) => {
          const result = await repository.reclaim(link, at);
          if (result.ok) return result.email;
          isPlayer = result.reason === 'not_a_guest';
          return null;
        }),
      );
      if (outcome === 'not_sent') return isPlayer ? { ok: true } : expired;
      if (outcome !== 'sent') return { ok: false, error: 'rate_limited', ...outcome };
      return { ok: true };
    },

    countTurned() {
      step('turned');
      // Nobody counted him before: all three steps of an account at once, so the funnel of newcomers keeps falling.
      for (const name of ['account_created', 'email_verified', 'character_created'] as const) {
        metrics.newcomerFunnel.inc({ step: name });
      }
      guests?.repository.countKept().then(
        (kept) => metrics.guestsKept.set(kept),
        (err: unknown) => logger.debug({ err: loggableError(err) }, 'guests not counted'),
      );
    },
    countTaken: () => step('taken'),
  };
  return service;
}
