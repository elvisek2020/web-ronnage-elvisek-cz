/**
 * Router mounted at `/api` (docs/milestones/M1.md §3): auth, public meta, characters; M4.1 e-mail
 * verification (docs/milestones/M4.1.md §5.2).
 * Conventions: `Cache-Control: no-store` on every response, errors as
 * `{ error: { code, i18nKey, params? } }`, unknown routes `404 not_found`, unexpected failures
 * `500 server_error` (logged, never echoed). Secrets, passwords, tokens and e-mails are never
 * logged.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  API_PATH_PREFIX,
  API_ROUTES,
  type AppearanceCatalogView,
  type MetaResponse,
  PROTOCOL_VERSION,
} from '@ronnage/protocol';
import { type ErrorRequestHandler, Router } from 'express';
import {
  createEmailVerificationGate,
  createEmailVerificationService,
} from '../auth/email-verification';
import { createPasswordHasher } from '../auth/password';
import { createPasswordResetService } from '../auth/password-reset';
import { createBugReportService } from '../bug-reports';
import { withCurrentCredentials } from '../auth/current-credentials';
import { createAuthService } from '../auth/service';
import { createCharacterService } from '../characters/service';
import { createGuestService } from '../guests/service';
import { loggableError } from '../logger';
import { mountAccountSettingsRoutes } from './account-settings-routes';
import { createVerificationSender, mountAuthRoutes } from './auth-routes';
import { mountBugReportRoutes } from './bug-report-routes';
import { mountCharacterRoutes } from './character-routes';
import { sendError } from './errors';
import { mountGuestRoutes } from './guest-routes';
import { mountHallOfFameRoutes } from './hall-of-fame-routes';
import { mountPasswordResetRoutes } from './password-reset-routes';
import { createLoginAttempts } from './login-attempts';
import { createRateLimiter } from './rate-limit';
import type { ApiDeps, EmailVerificationSettings, PasswordResetSettings } from './types';

/** Window of the per-account daily send limit (EMAIL_RESEND_MAX_PER_DAY counts per 24 h). */
const SECONDS_PER_DAY = 24 * 3600;

/**
 * `MetaResponse.appearance` (M4.3, spec §6.3): the catalog in slot order without render data;
 * deprecated options are left out (stored ones still resolve on the server).
 */
export function appearanceCatalogView(content: ContentBundle): AppearanceCatalogView {
  return {
    slots: content.appearance.slots.map((slot) => ({
      id: slot.id,
      kind: slot.kind,
      nameKey: slot.name_key,
      options: (content.appearance.options[slot.id] ?? [])
        .filter((option) => !option.deprecated)
        .map((option) => ({
          id: option.id,
          nameKey: option.name_key,
          ...(option.color === undefined ? {} : { color: option.color }),
          ...(option.classes === undefined ? {} : { classes: [...option.classes] }),
          ...(option.bodies === undefined ? {} : { bodies: [...option.bodies] }),
        })),
    })),
  };
}

/** GET /api/meta body; content is immutable for the process lifetime, so it is built once. */
export function buildMeta(
  content: ContentBundle,
  serverVersion: string,
  emailVerification: EmailVerificationSettings,
  passwordReset: PasswordResetSettings,
): MetaResponse {
  const rules = content.balance.character;
  return {
    serverVersion,
    protocolVersion: PROTOCOL_VERSION,
    classes: Object.values(content.classes)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((c) => ({
        id: c.id,
        nameKey: c.name_key,
        descriptionKey: c.description_key,
        color: c.appearance.color,
        appearanceDefaults: { ...c.appearance.defaults },
      })),
    character: {
      maxPerAccount: rules.max_per_account,
      nameMinLength: rules.name.min_length,
      nameMaxLength: rules.name.max_length,
      reservedNames: [...rules.reserved_names],
    },
    emailVerification: {
      required: emailVerification.required,
      resendCooldownS: emailVerification.resendCooldownS,
      linkTtlS: emailVerification.tokenTtlS,
    },
    appearance: appearanceCatalogView(content),
    passwordReset: {
      enabled: passwordReset.enabled,
      linkTtlS: passwordReset.tokenTtlS,
      resendCooldownS: passwordReset.cooldownS,
    },
    // P1.2: the static part has no window; the route fills in the live one per request (§5.5).
    maintenance: null,
  };
}

export function createApiRouter(deps: ApiDeps): Router {
  const { settings, metrics } = deps;
  const now = deps.now ?? Date.now;
  const logger = deps.logger.child({ component: 'api' });
  const limits = settings.rateLimits;
  const meta = buildMeta(
    deps.content,
    settings.serverVersion,
    settings.emailVerification,
    settings.passwordReset,
  );
  const passwords = deps.passwords ?? createPasswordHasher();
  // Every route: a password reset or a deleted account ends the access tokens from before it.
  const tokens = withCurrentCredentials(deps.tokens, deps.accounts);

  const auth = createAuthService({
    accounts: deps.accounts,
    sessions: deps.sessions,
    tokens,
    passwords,
    refreshTokenTtlS: settings.refreshTokenTtlS,
    refreshReuseGraceS: settings.refreshReuseGraceS,
    now,
    logger,
  });
  const characters = createCharacterService({
    characters: deps.characters,
    ...(deps.characterGate ? { gate: deps.characterGate } : {}),
    content: deps.content,
    ...(deps.inventory ? { inventory: deps.inventory } : {}),
    logger,
  });

  // M4.1 (ADR 0011): verification state is read from the DB on every gated request.
  const emailSettings = settings.emailVerification;
  const verification = createEmailVerificationService({
    tokens: deps.emailVerifications,
    mailer: deps.mailer,
    compose: deps.composeVerificationEmail,
    required: emailSettings.required,
    tokenTtlS: emailSettings.tokenTtlS,
    publicBaseUrl: emailSettings.publicBaseUrl,
    now,
    logger,
    metrics,
  });
  const emailGate = createEmailVerificationGate(deps.accounts, emailSettings.required);
  // Per-account send limits: deliberately not part of HttpRateLimits (never scaled).
  const mailLimit = () => ({
    cooldown: createRateLimiter({ max: 1, windowS: emailSettings.resendCooldownS }, now),
    daily: createRateLimiter({ max: emailSettings.resendMaxPerDay, windowS: SECONDS_PER_DAY }, now),
  });
  const accountMails = mailLimit();
  const sender = createVerificationSender({
    required: emailSettings.required,
    service: verification,
    ...accountMails,
    metrics,
  });
  // G1 (ADR 0098).
  const guests = createGuestService({
    guests: deps.guests,
    content: deps.content,
    accounts: deps.accounts,
    characters: deps.characters,
    tokens,
    passwords,
    links: verification,
    emailRequired: emailSettings.required,
    mailLimits: { account: accountMails, address: mailLimit() },
    refreshTokenTtlS: settings.refreshTokenTtlS,
    now,
    logger,
    metrics,
  });
  const registerPerIp = createRateLimiter(limits.registerPerIp, now);

  // P1 (ADR 0018): password reset; per-account send limits never scaled (like M4.1).
  const resetSettings = settings.passwordReset;
  const passwordReset = createPasswordResetService({
    accounts: deps.accounts,
    tokens: deps.passwordResets,
    passwordChanged: (accountId) => deps.moderation?.passwordChanges.tell(accountId),
    passwords,
    mailer: deps.mailer,
    compose: deps.composePasswordResetEmail,
    enabled: resetSettings.enabled,
    tokenTtlS: resetSettings.tokenTtlS,
    publicBaseUrl: resetSettings.publicBaseUrl,
    cooldown: createRateLimiter({ max: 1, windowS: resetSettings.cooldownS }, now),
    daily: createRateLimiter({ max: resetSettings.maxPerDay, windowS: SECONDS_PER_DAY }, now),
    now,
    logger,
    metrics,
  });
  // P1 (ADR 0019): in-game bug reports.
  const bugReports = createBugReportService({
    reports: deps.bugReports,
    characters: deps.characters,
    serverVersion: settings.serverVersion,
    now,
    logger,
    metrics,
  });
  // Shared by login (counts failures) and password reset confirm (clears those of the e-mail).
  const loginFailures = createLoginAttempts(
    { perEmailAndIp: limits.loginFailuresPerEmailAndIp, perEmail: limits.loginFailuresPerEmail },
    now,
  );

  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });

  mountAuthRoutes(router, {
    auth,
    settings,
    metrics,
    logger,
    limiters: {
      registerPerIp,
      loginPerIp: createRateLimiter(limits.loginPerIp, now),
      loginFailures,
      refreshPerIp: createRateLimiter(limits.refreshPerIp, now),
      verifyEmailPerIp: createRateLimiter(limits.verifyEmailPerIp, now),
    },
    accounts: deps.accounts,
    tokens,
    verification,
    emailVerifications: deps.emailVerifications,
    sender,
    guests,
    now,
  });

  mountGuestRoutes(router, {
    guests,
    settings,
    tokens,
    metrics,
    limiters: {
      guestPerIp: createRateLimiter(limits.guestPerIp, now),
      attemptPerIp: createRateLimiter(limits.loginPerIp, now),
      registerPerIp,
    },
    now,
  });

  mountPasswordResetRoutes(router, {
    service: passwordReset,
    metrics,
    logger,
    limiters: {
      requestPerIp: createRateLimiter(limits.passwordResetRequestPerIp, now),
      confirmPerIp: createRateLimiter(limits.passwordResetConfirmPerIp, now),
      loginFailures,
    },
  });

  // P1.2 (docs/milestones/P1.2.md §3.3, §5.5): the static body plus the live maintenance window.
  router.get(API_ROUTES.meta.slice(API_PATH_PREFIX.length), (_req, res) => {
    const open = guests.meta();
    const body: MetaResponse = {
      ...meta,
      maintenance: deps.maintenance?.info(now()) ?? null,
      ...(open ? { guests: open } : {}),
    };
    res.status(200).json(body);
  });

  mountCharacterRoutes(router, {
    characters,
    tokens,
    emailGate,
    metrics,
    logger,
    createLimiter: createRateLimiter(limits.createCharacterPerAccount, now),
    deleteLimiter: createRateLimiter(limits.deleteCharacterPerAccount, now),
    nameLimiter: createRateLimiter(limits.createCharacterPerAccount, now),
    now,
    ...(deps.saveBarrier ? { saveBarrier: deps.saveBarrier } : {}),
  });

  mountBugReportRoutes(router, {
    service: bugReports,
    tokens,
    limiter: createRateLimiter(limits.bugReportPerAccount, now),
    ...(deps.moderation ? { staff: deps.moderation } : {}),
    now,
    metrics,
    logger,
  });

  mountAccountSettingsRoutes(router, {
    repository: deps.accountSettings,
    tokens,
    readLimiter: createRateLimiter(limits.settingsReadPerAccount, now),
    writeLimiter: createRateLimiter(limits.settingsWritePerAccount, now),
    now,
    metrics,
    logger,
  });

  mountHallOfFameRoutes(router, {
    repository: deps.hallOfFame,
    tokens,
    emailGate,
    limiter: createRateLimiter(limits.hallOfFamePerAccount, now),
    xpToNext: deps.content.balance.progression.xp_to_next,
    now,
    metrics,
    logger,
  });

  router.use((_req, res) => sendError(res, 'not_found'));

  const onError: ErrorRequestHandler = (error: unknown, req, res, next) => {
    logger.error(
      { err: loggableError(error), method: req.method, path: req.path },
      'api request failed',
    );
    if (res.headersSent) {
      next(error);
      return;
    }
    sendError(res, 'server_error');
  };
  router.use(onError);
  return router;
}
