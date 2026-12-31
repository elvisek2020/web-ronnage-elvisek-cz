// The real server code with storage in memory and the real content, for the tools of the touch control only
// (docs/touch-tools.md). Started by `lab.mjs` through tsx; nothing of it is kept after the end.
//
// Beside the game it listens on a control port: POST a body of JavaScript, it runs with `lab` and answers JSON. Any
// page open in a browser of this Mac can reach the port, so it hears only who knows the token of this start.
import http from 'node:http';
import { madeUpPeople, ownAccount, PLAYING } from './people.mjs';

const tree = process.env.LAB_TREE;
const port = Number(process.env.LAB_PORT);
const controlToken = process.env.LAB_TOKEN;
if (!controlToken) throw new Error('LAB_TOKEN is missing: start the lab with lab.mjs');
const src = `${tree}/apps/server/src`;
const { createGameServer } = await import(`${src}/app.ts`);
const { loadContent, startZoneId } = await import(`${src}/content.ts`);
const store = await import(`${src}/persistence/index.ts`);
const { createLogger } = await import(`${src}/logger.ts`);
const { createAccessTokenService } = await import(`${src}/auth/tokens.ts`);
const { createEmailVerificationGate } = await import(`${src}/auth/email-verification.ts`);
const { CharacterDeletionGate } = await import(`${src}/characters/presence-gate.ts`);
const { CharacterSaveBarrier } = await import(`${src}/characters/save-barrier.ts`);
const { DEFAULT_HTTP_RATE_LIMITS, scaleRateLimits } = await import(`${src}/http/rate-limit.ts`);
const { createMetrics } = await import(`${src}/metrics/index.ts`);
const { inventoryRulesOf } = await import(`${src}/inventory/index.ts`);
const tokensOf = await import(`${src}/rooms/host/tokens.ts`);
const { APP_VERSION } = await import(`${src}/version.ts`);
const { createBotsApiServer, createBotsDirector } = await import(`${src}/bots/index.ts`);
const { buildVerificationEmail, createMailer, createMailTranslator, SERVER_I18N_KEYS } =
  await import(`${src}/mail/index.ts`);
const { GAME_MODULES } = await import(`${tree}/packages/sim/src/index.ts`);
const { Mob } = await import(`${tree}/packages/sim/src/modules/spawn/index.ts`);
const { Brain } = await import(`${tree}/packages/sim/src/modules/ai/index.ts`);
const { Position } = await import(`${tree}/packages/sim/src/modules/spatial/index.ts`);
const { Health } = await import(`${tree}/packages/sim/src/modules/vitals/index.ts`);
const { castingOf } = await import(`${tree}/packages/sim/src/modules/skills/index.ts`);
const { grantXp } = await import(`${tree}/packages/sim/src/modules/progression/index.ts`);
const { matchMaker } = await import(
  `${tree}/apps/server/node_modules/@colyseus/core/build/index.mjs`
);

const { bundle: content, hash } = await loadContent(
  // The client of Vite reads the same variable.
  process.env.RONNAGE_CONTENT_BUNDLE ?? `${tree}/content/dist/content.bundle.json`,
);
const logger = createLogger({ LOG_LEVEL: 'warn', NODE_ENV: 'development' });
const metrics = createMetrics();
// Only this process on 127.0.0.1 ever sees it.
const tokens = createAccessTokenService({ secret: `lab-only-${'0'.repeat(40)}`, ttlS: 900 });
const accounts = store.createMemoryAccountRepository();
const sessions = store.createMemorySessionRepository();
const quests = store.createMemoryQuestStore();
const accountSettings = store.createMemoryAccountSettingsStore();
const characters = store.createMemoryCharacterRepository({
  quests,
  settings: accountSettings,
  accounts,
});
const emailVerifications = store.createMemoryEmailVerificationRepository(accounts);
/** How long a sign-in lasts here. */
const REFRESH_TTL_S = 2_592_000;
// G1: guests, unless the tree is one from before them (`--tree`).
const GUESTS_PER_DAY = 5000;
const door = await import(`${src}/guests/door.ts`).then(
  (door) =>
    door.createGuestDoor?.({
      ...{ content: content.guests, max: 20, perDay: GUESTS_PER_DAY },
      counts: { countToday: (now) => guests.countToday(now), countKept: () => guests.countKept() },
    }),
  () => undefined,
);
// U1: made-up accounts for „Uživatelé“ (`lab.people`), unless the tree is one from before them.
const { accountsAdminRulesOf, AccountsDesk } = await import(`${src}/accounts-admin/index.ts`).catch(
  () => ({}),
);
const people =
  accountsAdminRulesOf &&
  store.createMemoryAccountsAdminRepository(accountsAdminRulesOf(content, REFRESH_TTL_S));
// One of them plays, as far as the tab can tell: nobody else is in this world.
if (AccountsDesk) {
  const { present } = AccountsDesk.prototype;
  AccountsDesk.prototype.present = function () {
    const found = present.call(this);
    found.accounts.add(PLAYING.account);
    found.levels.set(PLAYING.character, PLAYING.level);
    return found;
  };
}
const moderation = store.createMemoryModerationRepository(door, people);
const bugReports = store.createMemoryBugReportRepository();

/** Character id -> account id. */
const owners = new Map();
const inventory = store.createMemoryInventoryRepository(inventoryRulesOf(content), {
  quests,
  accountOf: (id) => owners.get(id) ?? id,
});
const create = characters.create.bind(characters);
characters.create = async (input, limit) => {
  const result = await create(input, limit);
  if (result.ok) {
    owners.set(result.character.id, input.accountId);
    lab.names.set(result.character.id, result.character.name);
  }
  return result;
};
const guests =
  door && store.createMemoryGuestRepository({ accounts, characters, sessions, emailVerifications });
if (guests) {
  const begin = guests.create.bind(guests);
  guests.create = async (input, now) => {
    const result = await begin(input, now);
    if (result.ok) owners.set(result.character.id, result.account.id);
    return result;
  };
  // The room asks its own storage who joins: here that is another one than the accounts.
  const profile = moderation.joinProfile.bind(moderation);
  moderation.joinProfile = (accountId, now) => {
    const kind = accounts.peek(accountId)?.kind;
    if (kind === 'guest' || kind === 'player') moderation.setGuest(accountId, kind);
    return profile(accountId, now);
  };
}

// The bots, without their service until somebody starts it with LAB_BOTS_TOKEN and `BOTS_API_URL` on port + 3.
const saveBarrier = new CharacterSaveBarrier();
const characterGate = new CharacterDeletionGate();
const bots = createBotsDirector({
  repository: store.createMemoryBotRepository({
    accounts: {
      create: (input) => accounts.create(input),
      findById: (id) => accounts.findById(id),
      setKind: (id, kind) => {
        accounts.setKind(id, kind);
        moderation.setBot(id);
      },
      setEmailVerifiedAt: (id, at) => accounts.setEmailVerifiedAt(id, at),
    },
    characters,
  }),
  tokens,
  content,
  rules: content.bots,
  zoneId: startZoneId(content),
  contentHash: hash,
  serverVersion: APP_VERSION,
  budgetMs: 100,
  metrics,
  logger,
  now: Date.now,
  gate: characterGate,
  saves: saveBarrier,
});
await bots.start();
if (process.env.LAB_BOTS_TOKEN) {
  createBotsApiServer({
    director: bots,
    token: process.env.LAB_BOTS_TOKEN,
    metrics,
    logger,
    now: Date.now,
  }).listen(port + 3, '127.0.0.1');
}

/** `tools/mail-sink` on this port of 127.0.0.1: e-mails go there and every address has to be confirmed. Without it nobody confirms. */
const smtpPort = Number(process.env.LAB_SMTP_PORT ?? 0);
const smtp = {
  host: '127.0.0.1',
  port: smtpPort,
  security: 'none',
  from: 'lab@ronnage.test',
  fromName: 'RonnAge',
  verifyCert: false,
};
const translate = createMailTranslator(content.i18n.cs, SERVER_I18N_KEYS);

const publicBaseUrl = `http://127.0.0.1:${port}`;
const server = createGameServer({
  zoneId: startZoneId(content),
  content,
  contentHash: hash,
  enforceContentHash: false,
  requireStores: false,
  modules: GAME_MODULES,
  tickRateHz: 10,
  serverVersion: APP_VERSION,
  logger,
  metrics,
  tokens,
  characters,
  emailGate: createEmailVerificationGate(accounts, smtpPort > 0),
  reconnectWindowS: 20,
  autosaveIntervalS: 60,
  saveBarrier,
  characterGate,
  bots,
  moderation,
  moderationPollIntervalS: 0,
  bugReports,
  inventory,
  hotbars: store.createMemoryHotbarRepository(),
  stores: new tokensOf.TokenMap()
    .set(tokensOf.DISCOVERY_STORE, store.createMemoryDiscoveryRepository())
    .set(tokensOf.QUEST_STORE, store.createMemoryQuestRepository(quests))
    .set(tokensOf.EVENT_STORE, store.createMemoryEventRepository()),
  eventsPollIntervalS: 0,
  eventsScheduleEnabled: false,
  // P1: the sea, the day and the walkers this many seconds ahead, so nobody waits for the water.
  worldClockOffsetS: Number(process.env.WORLD_CLOCK_OFFSET_S ?? 0),
  pingDb: () => Promise.resolve(true),
  gracefulShutdown: false,
  api: {
    accounts,
    sessions,
    emailVerifications,
    mailer: createMailer(
      smtpPort > 0 ? { kind: 'smtp', smtp } : { kind: 'disabled' },
      logger,
      'development',
    ),
    composeVerificationEmail: (input) => buildVerificationEmail(input, translate),
    passwordResets: store.createMemoryPasswordResetRepository({
      accounts,
      sessions,
      emailVerifications,
    }),
    composePasswordResetEmail: () => ({}),
    bugReports,
    moderation,
    accountSettings: store.createMemoryAccountSettingsRepository(characters, accountSettings),
    ...(guests ? { guests: { repository: guests, door, perDay: GUESTS_PER_DAY } } : {}),
    hallOfFame: store.createMemoryHallOfFameRepository(),
    characters,
    tokens,
    content,
    metrics,
    logger,
    settings: {
      serverVersion: APP_VERSION,
      refreshTokenTtlS: REFRESH_TTL_S,
      refreshReuseGraceS: 10,
      cookieSecure: 'auto',
      rateLimits: scaleRateLimits(DEFAULT_HTTP_RATE_LIMITS, 100),
      emailVerification: {
        required: smtpPort > 0,
        tokenTtlS: 86_400,
        publicBaseUrl,
        resendCooldownS: 60,
        resendMaxPerDay: 5,
      },
      passwordReset: {
        enabled: false,
        tokenTtlS: 3600,
        publicBaseUrl,
        cooldownS: 60,
        maxPerDay: 5,
      },
    },
  },
});
await server.listen(port + 2, '127.0.0.1');

const lab = {
  content,
  /** G1: the door of the guests, undefined in a tree from before them. */
  door,
  characters,
  inventory,
  quests,
  /** What players wrote through „Zpětná vazba“ (`all()`). */
  bugReports,
  /** The room of the zone, once somebody is in it. */
  async room() {
    const [found] = await matchMaker.query({ name: 'zone' });
    return found && matchMaker.getLocalRoomById(found.roomId);
  },
  /** Puts the character that came into the game last to a place, at once. */
  async move(x, z) {
    const room = await lab.room();
    const entity = [...room.byEntity.keys()].at(-1);
    room.sim.enqueue({ type: 'gm.teleport', actor: null, payload: { entity, x, z } });
  },
  /** The nearest living creature of a kind: `{entity, x, z, hp, casting}`, `casting` = the skill it is about to do. */
  async creature(templateId, at) {
    const { world } = (await lab.room()).sim;
    const all = await lab.creatures(templateId, at);
    const one = all.find(({ entity }) => (world.get(entity, Health)?.hp ?? 0) > 0);
    if (!one) return null;
    const { hp } = world.get(one.entity, Health);
    return { ...one, hp, casting: castingOf(world, one.entity)?.skillId ?? null };
  },
  /**
   * From now on writes down what happens: `[Date.now(), type, event]` of these types. A second call answers with it and stops.
   */
  async listen(types) {
    if (lab.heard) {
      const { list, stops } = lab.heard;
      for (const stop of stops) stop();
      lab.heard = undefined;
      return list;
    }
    const { bus } = (await lab.room()).sim;
    const list = [];
    const hear = (type) => bus.on(type, (event) => list.push([Date.now(), type, { ...event }]));
    lab.heard = { list, stops: types.map(hear) };
    return null;
  },
  /** Leaves somebody only this share of the health. */
  async weaken(entity, share) {
    const { world } = (await lab.room()).sim;
    const health = world.get(entity, Health);
    world.add(entity, Health, { ...health, hp: Math.max(1, Math.round(health.maxHp * share)) });
  },
  /** The character has come this far in a quest (before it comes into the game). */
  busy(id, questId, stage = 0) {
    const row = { questId, period: '', stage, counts: {}, points: {} };
    quests.active.set(id, new Map([...(quests.active.get(id) ?? []), [questId, row]]));
  },
  /** Everybody given is in one party (they are in the game). */
  async together(entities) {
    const { sim, byEntity } = await lab.room();
    const [host, ...others] = entities;
    for (const guest of others) {
      const characterId = byEntity.get(guest).record.id;
      sim.enqueue({ type: 'party.invite', actor: host, payload: { characterId } });
    }
  },
  /** The creatures of one kind, nearest to a place first: `{entity, x, z}`. */
  async creatures(templateId, { x, z }) {
    const { world } = (await lab.room()).sim;
    return world
      .query(Mob, Position)
      .filter((entity) => world.get(entity, Mob).templateId === templateId)
      .map((entity) => ({ entity, ...world.get(entity, Position) }))
      .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
  },
  /** Gives the nearest creatures of one kind a home at these places, `[x, z, heading]` each, and puts them there. */
  async settle(templateId, places) {
    const { world } = (await lab.room()).sim;
    const [[x, z]] = places;
    const found = await lab.creatures(templateId, { x, z });
    return places.map(([homeX, homeZ, heading = 0], n) => {
      const { entity } = found[n];
      world.add(entity, Mob, { ...world.get(entity, Mob), homeX, homeZ });
      world.add(entity, Brain, { ...world.get(entity, Brain), homeX, homeZ });
      world.add(entity, Position, { x: homeX, z: homeZ, heading });
      return entity;
    });
  },
  /** Sends every creature within `radius` of a place to live at `[x, z]`, but the kinds in `stay`. */
  async clear({ x, z, radius, to: [homeX, homeZ], stay = [] }) {
    const { world } = (await lab.room()).sim;
    for (const entity of [...world.query(Mob, Position)]) {
      const at = world.get(entity, Position);
      const mob = world.get(entity, Mob);
      if (stay.includes(mob.templateId) || Math.hypot(at.x - x, at.z - z) > radius) continue;
      world.add(entity, Mob, { ...mob, homeX, homeZ });
      world.add(entity, Brain, { ...world.get(entity, Brain), homeX, homeZ });
      world.add(entity, Position, { ...at, x: homeX, z: homeZ });
    }
  },
  /** D1: says something to the character that came last, as if the room did (for pictures of what needs more people). */
  async tell(type, payload) {
    const room = await lab.room();
    [...room.clients].at(-1).send(type, payload);
  },
  /** Makes the account of a character one of the staff (before it comes into the game). */
  staff(id, role = 'gm') {
    moderation.setRole(owners.get(id), role);
  },
  /** U1: fills „Uživatelé“ with made-up people and the account of this character. */
  people(id) {
    for (const account of madeUpPeople(content)) people.add(account);
    const accountId = owners.get(id);
    const { email, createdAt } = accounts.peek(accountId);
    people.add(ownAccount(content, { accountId, email, createdAt, id, name: lab.names.get(id) }));
  },
  /** Character id -> name. */
  names: new Map(),
  /** D2: the character has finished the quest of its companion (before it comes into the game); throws while he sleeps. */
  companion(id) {
    const [companion] = Object.values(
      content.balance.companions?.enabled ? content.companions : {},
    );
    const questId = companion.quest.id;
    const row = { questId, period: '', xpApplied: true, xp: 0, sp: 0 };
    quests.done.set(id, new Map([[`${questId}|`, row]]));
  },
  /** The character has accepted the first `count` side quests of the content (before it comes into the game): a full list of tracked ones. */
  tracked(id, count) {
    const rows = Object.values(content.quests.quests)
      .filter(({ category }) => category === 'side')
      .slice(0, count)
      .map(({ id: questId }) => [
        questId,
        { questId, period: '', stage: 0, counts: {}, points: {} },
      ]);
    quests.active.set(id, new Map(rows));
  },
  /** The plan of the bots of the server (`BotsDirector`). */
  bots,
  /** R3: lends the character that came last an answer, null = gives it back. */
  async lend(answer, rank = 3) {
    const room = await lab.room();
    const entity = [...room.byEntity.keys()].at(-1);
    room.sim.enqueue({ type: 'branches.lend', actor: null, payload: { entity, answer, rank } });
  },
  /** R3: the own answer of the character that came last with so many buttons, the level it takes, and skill points on top of what it has. */
  async answer(answer, rank, points) {
    const room = await lab.room();
    const entity = [...room.byEntity.keys()].at(-1);
    grantXp(room.sim, entity, 10_000_000, points, null);
    room.sim.enqueue({ type: 'branches.restore', actor: null, payload: { entity, answer, rank } });
  },
  /** Puts a character that is not in the game to a place, with a level, things in the bag, things it wears and gold. */
  async prepare(id, { x, z, level = 1, gold = 0, things = [], wears = [] }) {
    const accountId = owners.get(id);
    const all = await characters.listByAccount(accountId);
    const one = all.find((character) => character.id === id);
    await characters.saveState({
      characterId: id,
      expectedVersion: one.version,
      zoneId: one.zoneId,
      x,
      z,
      heading: 0,
      hp: 5000,
      mp: 5000,
      level,
      xp: 0,
      sp: 0,
      leftWorld: false,
    });
    const { revision } = await inventory.load(id, { items: [], gold: 0 });
    const ops = things.map(([itemId, qty], n) => ({
      op: 'create',
      itemId,
      qty,
      slot: `bag:${n}`,
    }));
    for (const itemId of wears) {
      const slot = `equip:${content.items[itemId].slot}`;
      ops.push({ op: 'create', itemId, qty: 1, slot });
    }
    if (gold > 0) ops.push({ op: 'currency', delta: gold });
    if (ops.length === 0) return;
    const given = await inventory.apply({
      characterId: id,
      reason: 'gm_grant',
      expectedRevision: revision,
      ops,
    });
    if (!given.ok) throw new Error(JSON.stringify(given));
  },
};

const AsyncFunction = (async () => {}).constructor;
http
  .createServer(async (request, response) => {
    if (request.headers['x-lab-token'] !== controlToken) {
      // Before a byte of the body is read; the connection goes with it.
      response.writeHead(403, { connection: 'close' }).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    try {
      const value = await new AsyncFunction('lab', body)(lab);
      response.end(JSON.stringify(value ?? null));
    } catch (error) {
      response.statusCode = 500;
      response.end(String(error?.stack ?? error));
    }
  })
  .listen(port + 1, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));
