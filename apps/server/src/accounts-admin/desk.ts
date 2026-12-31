/**
 * U1 (ADR 0106): answers the three commands of „Uživatelé“: what the database holds, and over it what only the room knows (who is in the world
 * now, and on which level). The role, the audit row before every answer and `gm_result` stay in ZoneSocial.
 */
import {
  type AccountsGmCommandName,
  ACCOUNTS_GM_COMMAND_NAMES,
  type AccountsServerMessages,
  type GmAccountBase,
  type GmAccountItemsMessage,
  type GmAccountMessage,
  type GmAccountsMessage,
  type GmCommandPayload,
} from '@ronnage/protocol';
import type { EntityId } from '@ronnage/sim';
import type { AccountItemsRef, AccountMute, AccountPerson, AccountsAdminRepository } from './types';

export type AccountsCommand = Extract<GmCommandPayload, { cmd: AccountsGmCommandName }>;

const NAMES: ReadonlySet<string> = new Set(ACCOUNTS_GM_COMMAND_NAMES);

export function isAccountsCommand(payload: GmCommandPayload): payload is AccountsCommand {
  return NAMES.has(payload.cmd);
}

/** `params` of the audit row. The search text may be an address, so the row only says that there was one. */
export function accountsAuditParams(payload: AccountsCommand): Record<string, unknown> {
  switch (payload.cmd) {
    case 'accounts_list': {
      const { kind, order, offset, query } = payload;
      return { kind, order, offset, search: query !== undefined };
    }
    case 'account_show':
      return {};
    case 'account_items': {
      const { place, character } = payload;
      return { place, ...(character === undefined ? {} : { character }) };
    }
  }
}

/** Somebody in the world, as `ZoneSocialHost.members` has him: spawned, not lingering after a fight. */
export interface PresentCharacter {
  readonly accountId: string;
  readonly record: { readonly id: string };
  readonly entity: EntityId | null;
}

export interface AccountsRoom {
  members(): readonly PresentCharacter[];
  /** Level of an entity now; undefined = the room cannot tell, the stored one counts. */
  levelOf(entity: EntityId): number | undefined;
}

/** How the wire says the end of a ban or a mute (`gm_player` does the same): null = none, 0 = for ever, else epoch ms. */
export interface EndTimes {
  bannedUntil(until: Date | null): number | null;
  mutedUntil(mute: AccountMute | null): number | null;
}

/** The message and, for a list, the rows it has. */
export type AccountsAnswer = {
  [T in keyof AccountsServerMessages]: {
    readonly type: T;
    readonly message: AccountsServerMessages[T];
    readonly count?: number;
  };
}[keyof AccountsServerMessages];

/** Reads that may wait behind the running one. More is no person at a panel. */
const MAX_WAITING = 4;

const ms = (at: Date | null): number | null => at?.getTime() ?? null;

export class AccountsDesk {
  /** One read at a time for the whole room: it never takes more than one connection from the saves of the game. */
  private last: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(
    private readonly repository: AccountsAdminRepository,
    private readonly room: AccountsRoom,
    private readonly ends: EndTimes,
    private readonly now: () => number,
  ) {}

  /** null = `account_not_found`. Rejects when the database cannot answer. */
  async answer(payload: AccountsCommand): Promise<AccountsAnswer | null> {
    switch (payload.cmd) {
      case 'accounts_list': {
        const message = await this.list(payload);
        return { type: 'gm_accounts', message, count: message.rows.length };
      }
      case 'account_show': {
        const message = await this.show(payload.account);
        return message ? { type: 'gm_account', message } : null;
      }
      case 'account_items': {
        const message = await this.items(payload);
        return message ? { type: 'gm_account_items', message } : null;
      }
    }
  }

  private inTurn<T>(read: () => Promise<T>): Promise<T> {
    if (this.waiting > MAX_WAITING) return Promise.reject(new Error('too many reads of accounts'));
    this.waiting += 1;
    const run = this.last.then(read).finally(() => {
      this.waiting -= 1;
    });
    this.last = run.catch(() => undefined);
    return run;
  }

  private async list({
    kind,
    order,
    query,
    offset,
    limit,
  }: Extract<AccountsCommand, { cmd: 'accounts_list' }>): Promise<GmAccountsMessage> {
    const page = await this.inTurn(() =>
      this.repository.list(
        { kind, order, query: query ?? null, offset, limit },
        new Date(this.now()),
      ),
    );
    const present = this.present();
    return {
      kind,
      order,
      offset,
      total: page.total,
      rows: page.rows.map((row) => ({
        ...this.baseOf(row, present),
        characters: row.characters
          .map(({ id, name, classId, level }) => ({
            name,
            classId,
            level: present.levels.get(id) ?? level,
          }))
          .sort((a, b) => b.level - a.level),
        ...(row.deletedMatch === null ? {} : { deletedMatch: row.deletedMatch }),
        ...(kind === 'guest' ? { leavesAt: ms(row.leavesAt) } : {}),
      })),
      counts: { ...page.counts },
    };
  }

  private async show(accountId: string): Promise<GmAccountMessage | null> {
    const found = await this.inTurn(() => this.repository.show(accountId, new Date(this.now())));
    if (!found) return null;
    const present = this.present();
    return {
      ...this.baseOf(found, present),
      kind: found.kind,
      characters: found.characters.map((character) => ({
        ...character,
        level: present.levels.get(character.id) ?? character.level,
        createdAt: character.createdAt.getTime(),
        lastPlayedAt: ms(character.lastPlayedAt),
        deletedAt: ms(character.deletedAt),
        online: present.levels.has(character.id),
      })),
      shared: found.shared && { ...found.shared },
      ...(found.kind === 'guest' ? { leavesAt: ms(found.leavesAt) } : {}),
    };
  }

  private async items({
    account,
    character,
    place,
  }: Extract<AccountsCommand, { cmd: 'account_items' }>): Promise<GmAccountItemsMessage | null> {
    let ref: AccountItemsRef;
    if (place === 'shared') ref = { place, account };
    else if (character === undefined) return null;
    else ref = { place, account, character };
    const held = await this.inTurn(() => this.repository.items(ref));
    if (!held) return null;
    return {
      account,
      character: ref.place === 'shared' ? null : ref.character,
      place,
      currency: held.currency,
      slots: held.slots,
      items: held.items.map(({ itemId, qty, slot }) => ({ itemId, qty, slot })),
    };
  }

  /** Read after the database answered: what the room says is the newer truth. */
  private present() {
    const accounts = new Set<string>();
    /** Character id → level; undefined = in the world, level unknown. */
    const levels = new Map<string, number | undefined>();
    for (const { accountId, record, entity } of this.room.members()) {
      if (entity === null) continue;
      accounts.add(accountId);
      levels.set(record.id, this.room.levelOf(entity));
    }
    return { accounts, levels };
  }

  private baseOf(person: AccountPerson, { accounts }: { accounts: Set<string> }): GmAccountBase {
    return {
      id: person.id,
      ref: person.id.slice(0, 8),
      email: person.email,
      emailVerified: person.emailVerified,
      role: person.role,
      createdAt: person.createdAt.getTime(),
      lastLoginAt: ms(person.lastLoginAt),
      lastPlayedAt: ms(person.lastPlayedAt),
      online: accounts.has(person.id),
      bannedUntil: this.ends.bannedUntil(person.bannedUntil),
      mutedUntil: this.ends.mutedUntil(person.mute),
    };
  }
}
