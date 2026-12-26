/**
 * In-memory BotRepository with the semantics of the Drizzle one (M4.19, ADR 0064). For tests only.
 */
import { randomUUID } from 'node:crypto';
import { BOTS_LIMITS, type GmBotsReport } from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import {
  BOT_PASSWORD_HASH,
  type BotsLifeWish,
  type BotProfile,
  type BotRepository,
  type BotRestart,
  type NewLoadRun,
} from '../bots/types';
import type { CharacterRepository } from '../characters/types';
import type { MemoryAccountRepository, MemoryCharacterRepository } from './memory';

export interface MemoryBotOptions {
  /** Where the accounts and characters of new bots go; absent = ids only. */
  readonly accounts?: Pick<MemoryAccountRepository, 'create' | 'setKind' | 'setEmailVerifiedAt'> &
    Partial<Pick<MemoryAccountRepository, 'findById'>>;
  readonly characters?: Pick<CharacterRepository, 'create'> &
    Partial<Pick<MemoryCharacterRepository, 'rename' | 'softDelete'>>;
}

export interface MemoryBotRepository extends BotRepository {
  /** Test helper: every following call rejects while set. */
  failing: boolean;
  /** Test helper: names that count as taken. */
  readonly takenNames: Set<string>;
  /** Test helper: who changed the wish last. */
  changedBy(): string | null;
}

interface Run extends NewLoadRun {
  readonly id: string;
  readonly startedAt: number;
  end: Pick<GmBotsReport, 'endedAt' | 'outcome'> | null;
  steps: GmBotsReport['steps'];
}

export function createMemoryBotRepository(options: MemoryBotOptions = {}): MemoryBotRepository {
  const slots = new Map<number, BotProfile>();
  let life: { wish: BotsLifeWish; by: string } | null = null;
  /** Oldest first. */
  let runs: Run[] = [];
  const takenNames = new Set<string>();

  const reportOf = ({ end, ...run }: Run): GmBotsReport[] =>
    end ? [structuredClone({ ...run, ...end })] : [];
  const openRun = (id?: string) =>
    runs.find((run) => run.end === null && (id === undefined || run.id === id));
  const ended = () => runs.filter((run) => run.end !== null).reverse();

  /** Like a database that may be away; everything else happens in one step. */
  const answer = async <T>(body: () => T | Promise<T>): Promise<T> => {
    await Promise.resolve();
    if (repository.failing) throw new Error('database unavailable');
    return body();
  };

  const repository: MemoryBotRepository = {
    failing: false,
    takenNames,
    changedBy: () => life?.by ?? null,

    profiles: () => answer(() => [...slots.values()].sort((a, b) => a.slot - b.slot)),

    create: ({ slot, email, character }) =>
      answer(async () => {
        if (slots.has(slot)) return { ok: false, reason: 'slot_taken' } as const;
        if (takenNames.has(character.nameKey)) return { ok: false, reason: 'name_taken' } as const;
        let accountId: string = randomUUID();
        if (options.accounts) {
          const created = await options.accounts.create({ email, passwordHash: BOT_PASSWORD_HASH });
          if (!created.ok) throw new Error('bot e-mail taken');
          accountId = created.account.id;
          options.accounts.setKind(accountId, 'bot');
          options.accounts.setEmailVerifiedAt(accountId, new Date(0));
        }
        let characterId: string = randomUUID();
        if (options.characters) {
          const created = await options.characters.create({ ...character, accountId }, 1);
          if (!created.ok) return { ok: false, reason: 'name_taken' } as const;
          characterId = created.character.id;
        }
        takenNames.add(character.nameKey);
        const { name, classId } = character;
        const profile: BotProfile = { slot, accountId, characterId, name, classId };
        slots.set(slot, profile);
        return { ok: true, profile } as const;
      }),

    rename: (profile, to) =>
      answer(() => {
        const stored = slots.get(profile.slot);
        if (
          stored?.characterId !== profile.characterId ||
          stored.accountId !== profile.accountId ||
          stored.name !== profile.name
        ) {
          return 'gone';
        }
        const before = characterNameKey(stored.name);
        if (to.nameKey !== before && takenNames.has(to.nameKey)) return 'name_taken';
        const outcome = options.characters?.rename?.(profile.characterId, to) ?? 'renamed';
        if (outcome !== 'renamed') return outcome;
        takenNames.delete(before);
        takenNames.add(to.nameKey);
        slots.set(stored.slot, { ...stored, name: to.name });
        return outcome;
      }),

    restart: (bots, mayGo) =>
      answer(async () => {
        const fitting: BotRestart[] = [];
        for (const bot of bots) {
          const { slot, accountId, characterId } = bot.profile;
          const stored = slots.get(slot);
          if (stored?.accountId !== accountId || stored.characterId !== characterId) continue;
          const owner = options.accounts?.findById
            ? await options.accounts.findById(accountId)
            : { kind: 'bot' };
          if (owner?.kind === 'bot') fitting.push(bot);
        }
        // Everybody is asked first: here a transaction cannot be taken back.
        if (!fitting.every(({ profile }) => mayGo(profile.characterId))) return null;
        const renewed: BotProfile[] = [];
        for (const { profile, character } of fitting) {
          const { slot, accountId } = profile;
          let characterId: string = randomUUID();
          const { characters } = options;
          if (characters?.softDelete) {
            const gone = await characters.softDelete(accountId, profile.characterId, () => 'ok');
            if (!gone.ok) continue;
          }
          if (characters) {
            const created = await characters.create({ ...character, accountId }, 1);
            if (!created.ok) throw new Error(`bot not created: ${created.reason}`);
            characterId = created.character.id;
          }
          const { name, classId } = character;
          takenNames.delete(characterNameKey(profile.name));
          takenNames.add(character.nameKey);
          const next: BotProfile = { slot, accountId, characterId, name, classId };
          slots.set(slot, next);
          renewed.push(next);
        }
        return renewed;
      }),

    life: () => answer(() => (life ? structuredClone(life.wish) : null)),
    saveLife: (wish, by) =>
      answer(() => {
        life = { wish: structuredClone(wish), by };
      }),

    startRun: (run, now) =>
      answer(() => {
        if (openRun()) return null;
        const id = randomUUID();
        runs.push({ ...run, id, startedAt: now.getTime(), end: null, steps: [] });
        return id;
      }),
    saveSteps: (id, steps) =>
      answer(() => {
        const run = openRun(id);
        if (run) run.steps = structuredClone([...steps]);
      }),
    endRun: (id, outcome, steps, now) =>
      answer(() => {
        const run = openRun(id);
        if (!run) return null;
        run.steps = structuredClone([...steps]);
        run.end = { endedAt: now.getTime(), outcome };
        const kept = new Set(ended().slice(0, BOTS_LIMITS.keptReports));
        runs = runs.filter((other) => other.end === null || kept.has(other));
        return reportOf(run)[0] ?? null;
      }),
    closeOpenRuns: (now) =>
      answer(() => {
        const run = openRun();
        if (run) run.end = { endedAt: now.getTime(), outcome: 'restart' };
        return run ? 1 : 0;
      }),
    reports: (limit) =>
      answer(() =>
        ended()
          .flatMap(reportOf)
          .slice(0, Math.min(BOTS_LIMITS.keptReports, Math.max(1, Math.floor(limit)))),
      ),
  };
  return repository;
}
