/**
 * M4.19 (docs/modules/bots.md, „Služba“): a bot of the load test is the `Bot` of the load tool: it walks,
 * fights, loots, uses skills, trades and takes quests. Only where it walks follows from the plan: around the
 * chosen character, or around the place the server put it.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  Bot,
  type BotGrid,
  type BotReport,
  collisionGridFor,
  type HurtingGround,
  isReachable,
  type Point,
  type QuestWorld,
  questWorldOf,
  type Random,
  type ShopWorld,
  shopWorldOf,
  type SkillInfo,
} from '@ronnage/loadtest/kit';
import type { BotsPlan } from '@ronnage/protocol/bots-service';
import { type EndReason, reasonOfCode } from '../outcome';
import type { BotPlayer, PlayerHooks } from '../player';
import { creaturePeopleOf, withoutCreaturePeople, withoutEvents, withoutRareHunts } from '../rare';
import { withoutWalkers } from '../walkers';

/** Share of the bots with a habit, spread evenly over the slots (the same mix as the usual `pnpm loadtest`). */
const RUN = 0.5;
const SKILLS = 0.5;
const SHOP = 0.2;
const QUESTS = 0.5;
/** A bot spread over the world stays this near to where the server put it. */
const WANDER_M = 40;

/** This far beyond the gather radius it may fight or visit people; farther it runs back, whatever it does … */
const STRAY_M = 6;
/** … and tries again after this long (the character walks on). */
const RECALL_MS = 2_500;

const has = (slot: number, share: number): boolean =>
  Math.floor((slot + 1) * share) > Math.floor(slot * share);

/** Skills by pairs of slots: the classes alternate, both get their part. */
const usesSkills = (slot: number): boolean => has(Math.floor(slot / 2), SKILLS);

export type LoadPlan = Extract<BotsPlan, { mode: 'load' }>;

/** Next walk of a bot: near the chosen character, or null = wander from here. */
export function loadDestination(
  plan: LoadPlan | null,
  radiusM: number,
  grid: BotGrid,
  random: Random,
): Point | null {
  if (plan?.place !== 'gathered' || !plan.anchor) return null;
  const { anchor } = plan;
  for (let i = 0; i < 24; i++) {
    const angle = random() * 2 * Math.PI;
    // The root spreads the points evenly over the circle.
    const metres = Math.sqrt(random()) * radiusM;
    const x = Math.round((anchor.x + Math.sin(angle) * metres) * 100) / 100;
    const z = Math.round((anchor.z + Math.cos(angle) * metres) * 100) / 100;
    if (isReachable(grid, x, z)) return { x, z };
  }
  return null;
}

/** Whether a gathered bot has lost its character (or the character it). */
export function isStray(plan: LoadPlan | null, radiusM: number, own: Point): boolean {
  if (plan?.place !== 'gathered' || !plan.anchor) return false;
  return Math.hypot(own.x - plan.anchor.x, own.z - plan.anchor.z) > radiusM + STRAY_M;
}

/** Traders or givers a bot may visit now: all, or those around the gathered crowd. */
export function peopleInReach<P extends Point>(
  people: Readonly<Record<string, readonly P[]>>,
  plan: LoadPlan | null,
  radiusM: number,
): Readonly<Record<string, readonly P[]>> {
  if (plan?.place !== 'gathered' || !plan.anchor) return people;
  const { anchor } = plan;
  return Object.fromEntries(
    Object.entries(people).map(([zone, list]) => [
      zone,
      list.filter((p) => Math.hypot(p.x - anchor.x, p.z - anchor.z) <= radiusM + STRAY_M),
    ]),
  );
}

export interface LoadBotDeps {
  slot: number;
  gameUrl: string;
  contentHash: string;
  content: ContentBundle;
  skillCatalog: Readonly<Record<string, SkillInfo>>;
  /** Where it may walk to and stay: without burning ground. */
  gridFor: (zoneId: string) => BotGrid;
  hazardsFor: (zoneId: string) => HurtingGround | null;
  /** The plan now; null = no load test. */
  plan: () => LoadPlan | null;
  random: Random;
  log: (line: string) => void;
}

export class LoadBot implements BotPlayer {
  readonly calm = true;
  private readonly bot: Bot;
  private zoneId = '';
  private refused: EndReason | null = null;
  private done = false;
  private recalledAtMs = -Infinity;

  constructor(
    { slot, content: bundle, plan, random, ...deps }: LoadBotDeps,
    private readonly hooks: PlayerHooks,
  ) {
    const content = withoutEvents(withoutWalkers(withoutCreaturePeople(withoutRareHunts(bundle))));
    const radiusM = content.bots?.load.gather_radius_m ?? 0;
    const shops = shopWorldOf(content);
    const shopWorld: ShopWorld = {
      ...shops,
      get traders() {
        return peopleInReach(shops.traders, plan(), radiusM);
      },
    };
    const quests = questWorldOf(content);
    const questWorld: QuestWorld | undefined = quests && {
      ...quests,
      get people() {
        return peopleInReach(quests.people, plan(), radiusM);
      },
    };
    const destination = () => loadDestination(plan(), radiusM, deps.gridFor(this.zoneId), random);
    this.bot = new Bot({
      index: slot,
      label: `slot ${slot}`,
      login: async () => {
        const login = await hooks.session();
        if (login.ok) return login;
        this.refused = login.reason;
        throw new Error(`session: ${login.reason}`);
      },
      contentHash: deps.contentHash,
      baseUrl: deps.gameUrl,
      wanderRadiusM: WANDER_M,
      attack: true,
      leaveRare: true,
      leaveMobs: creaturePeopleOf(content),
      hazardsFor: deps.hazardsFor,
      loot: true,
      autoLoot: true,
      currencyId: content.balance.currency.id,
      run: has(slot, RUN),
      chatPerMinute: 0,
      steer: false,
      ...(usesSkills(slot) ? { skillCatalog: deps.skillCatalog } : {}),
      ...(has(slot, SHOP) ? { shopWorld } : {}),
      ...(questWorld && has(slot, QUESTS) ? { questWorld } : {}),
      random,
      destination: () => destination(),
      recall: (own) => {
        if (!isStray(plan(), radiusM, own)) return null;
        if (Date.now() - this.recalledAtMs < RECALL_MS) return 'wait';
        this.recalledAtMs = Date.now();
        return destination() ?? 'wait';
      },
      onDied: (hazard) => deps.log(`slot ${slot}: died${hazard ? ` of ${hazard}` : ''}`),
      onLost: (code) => this.end(reasonOfCode(code) ?? 'lost'),
      reconnect: false,
      gridFor: (zoneId) => {
        this.zoneId = zoneId;
        return deps.gridFor(zoneId);
      },
      collisionFor: (zoneId) => collisionGridFor(content, zoneId),
      log: deps.log,
    });
  }

  /** Counters of the load tool (logs, tests). */
  get report(): BotReport {
    return this.bot.report;
  }

  async start(): Promise<void> {
    await this.bot.start();
    const { report, failureCode } = this.bot;
    if (report.failure === undefined) {
      if (!this.done) this.hooks.playing();
      return;
    }
    this.end(
      this.refused ??
        reasonOfCode(failureCode) ??
        (report.failure.includes('timeout') ? 'timeout' : 'join_failed'),
    );
  }

  async stop(): Promise<void> {
    this.done = true;
    await this.bot.stop();
  }

  private end(reason: EndReason): void {
    if (this.done) return;
    this.done = true;
    this.hooks.ended(reason);
  }
}
