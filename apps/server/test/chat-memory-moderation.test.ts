/**
 * M4.7 in-memory ModerationRepository (docs/milestones/M4.7.md §4.3): implicit accounts, blocks
 * (limit, already, unblock by renamed name), mutes (precedence, expiry, revoke), audit, reports,
 * failure injection. W2's shared contract cases run against it as well.
 */
import { describe, expect, it } from 'vitest';
import type { AuditEntryInput, NewPlayerReportInput } from '../src/moderation/types';
import { createMemoryModerationRepository } from '../src/persistence/memory-moderation';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);
const BY = { accountId: 'gm-1', label: 'gm:Správka' };

function auditEntry(overrides: Partial<AuditEntryInput> = {}): AuditEntryInput {
  return {
    source: 'game',
    actorAccountId: 'gm-1',
    actorLabel: 'gm:Správka',
    actorRole: 'gm',
    command: 'mute',
    targetAccountId: 'p-1',
    targetLabel: 'Hráč',
    params: { minutes: 5 },
    result: 'ok',
    applied: true,
    ...overrides,
  };
}

function report(overrides: Partial<NewPlayerReportInput> = {}): NewPlayerReportInput {
  return {
    reporterAccountId: 'r-1',
    reporterCharacterId: null,
    targetAccountId: 't-1',
    targetCharacterId: null,
    targetName: 'Cíl',
    category: 'spam',
    note: null,
    zoneId: 'zone.test',
    context: [{ ts: 1, channel: 'say', from: 'Cíl', text: 'kup zlato' }],
    ...overrides,
  };
}

describe('memory moderation repository', () => {
  it('treats unknown accounts as existing players until forgotten', async () => {
    const repo = createMemoryModerationRepository();
    expect(await repo.joinProfile('a', NOW)).toEqual({
      accountId: 'a',
      role: 'player',
      bannedUntil: null,
      mute: null,
      blocks: [],
      kind: 'player',
    });
    expect(await repo.roleOf('a')).toBe('player');
    repo.setRole('a', 'gm');
    expect(await repo.roleOf('a')).toBe('gm');
    repo.setBannedUntil('a', new Date(NOW.getTime() + 60_000));
    expect(await repo.staffStatusOf('a', NOW)).toEqual({
      role: 'gm',
      bannedUntil: new Date(NOW.getTime() + 60_000),
    });
    repo.forgetAccount('a');
    expect(await repo.staffStatusOf('a', NOW)).toBeNull();
    expect(await repo.joinProfile('a', NOW)).toBeNull();
    expect(await repo.roleOf('a')).toBeNull();
    expect(await repo.statuses(['a', 'b'], NOW)).toEqual([
      { accountId: 'b', role: 'player', bannedUntil: null, mute: null },
    ]);
  });

  it('reports a ban only while it lies in the future', async () => {
    const repo = createMemoryModerationRepository();
    repo.setBannedUntil('a', later(1000));
    expect((await repo.joinProfile('a', NOW))?.bannedUntil).toEqual(later(1000));
    expect((await repo.joinProfile('a', later(1000)))?.bannedUntil).toBeNull();
  });

  it('blocks with already / limit and lists oldest first', async () => {
    const repo = createMemoryModerationRepository();
    const input = (n: number) => ({
      accountId: 'a',
      blockedAccountId: `b${n}`,
      blockedName: `Jméno${n}`,
      blockedNameKey: `jméno${n}`,
    });
    expect(await repo.block(input(1), 2, NOW)).toBe('ok');
    expect(await repo.block(input(1), 2, later(1))).toBe('already');
    expect(await repo.block(input(2), 2, later(2))).toBe('ok');
    expect(await repo.block(input(3), 2, later(3))).toBe('limit');
    expect(await repo.listBlocks('a')).toEqual([
      { blockedAccountId: 'b1', blockedName: 'Jméno1', createdAt: NOW },
      { blockedAccountId: 'b2', blockedName: 'Jméno2', createdAt: later(2) },
    ]);
    expect((await repo.joinProfile('a', NOW))?.blocks).toHaveLength(2);
    await expect(repo.block({ ...input(9), blockedAccountId: 'a' }, 100, NOW)).rejects.toThrow();
  });

  it('unblocks by the stored name key or by a current name of the blocked account', async () => {
    const repo = createMemoryModerationRepository();
    await repo.block(
      { accountId: 'a', blockedAccountId: 'b', blockedName: 'Starý', blockedNameKey: 'starý' },
      10,
      NOW,
    );
    await repo.block(
      { accountId: 'a', blockedAccountId: 'c', blockedName: 'Céčko', blockedNameKey: 'céčko' },
      10,
      NOW,
    );
    expect(await repo.unblock('a', 'nový')).toBe('not_blocked');
    repo.setCharacterNameKey('b', 'nový');
    expect(await repo.unblock('a', 'nový')).toBe('ok');
    expect(await repo.unblock('a', 'céčko')).toBe('ok');
    expect(await repo.listBlocks('a')).toEqual([]);
  });

  it('mutes with audit, picks the latest end (permanent wins) and revokes active mutes', async () => {
    const repo = createMemoryModerationRepository();
    const short = await repo.mute(
      { accountId: 'p', kind: 'mute', reason: null, expiresAt: later(60_000), by: BY },
      auditEntry(),
      NOW,
    );
    expect(short).toMatchObject({ accountId: 'p', kind: 'mute', version: 1, revokedAt: null });
    await repo.mute(
      { accountId: 'p', kind: 'mute', reason: 'spam', expiresAt: later(120_000), by: BY },
      auditEntry(),
      NOW,
    );
    expect((await repo.statuses(['p'], NOW))[0]?.mute).toEqual({ until: later(120_000) });
    await repo.mute(
      { accountId: 'p', kind: 'mute', reason: null, expiresAt: null, by: BY },
      auditEntry(),
      NOW,
    );
    expect((await repo.statuses(['p'], NOW))[0]?.mute).toEqual({ until: null });
    expect(await repo.unmute('p', BY, auditEntry({ command: 'unmute' }), later(90_000))).toBe(2);
    expect((await repo.statuses(['p'], later(90_000)))[0]?.mute).toBeNull();
    expect(repo.sanctions().filter((s) => s.revokedAt !== null)).toHaveLength(2);
    expect(repo.sanctions().find((s) => s.revokedAt !== null)).toMatchObject({
      revokedByLabel: 'gm:Správka',
      version: 2,
    });
    expect(repo.audit().map((a) => a.command)).toEqual(['mute', 'mute', 'mute', 'unmute']);
  });

  it('ignores expired mutes', async () => {
    const repo = createMemoryModerationRepository();
    await repo.mute(
      { accountId: 'p', kind: 'mute', reason: null, expiresAt: later(1000), by: BY },
      auditEntry(),
      NOW,
    );
    expect((await repo.statuses(['p'], later(1000)))[0]?.mute).toBeNull();
  });

  it('appends audit rows with increasing ids', async () => {
    const repo = createMemoryModerationRepository();
    const first = await repo.appendAudit(auditEntry({ command: 'kick' }), NOW);
    const second = await repo.appendAudit(auditEntry({ command: 'announce' }), later(1));
    expect(second.id).toBeGreaterThan(first.id);
    expect(repo.audit()).toEqual([first, second]);
  });

  it('stores reports, counts them per hour and deletes old resolved ones only', async () => {
    const repo = createMemoryModerationRepository();
    const stored = await repo.insertReport(report(), NOW);
    expect(stored).toMatchObject({ status: 'new', version: 1, resolvedAt: null });
    await repo.insertReport(report(), later(10));
    await repo.insertReport(report({ reporterAccountId: 'r-2' }), later(10));
    expect(await repo.countReportsSince('r-1', NOW)).toBe(2);
    expect(await repo.countReportsSince('r-1', later(5))).toBe(1);
    expect(await repo.deleteResolvedReportsBefore(later(1_000_000))).toBe(0);
    expect(repo.reports()).toHaveLength(3);
  });

  it('fails on request like a database outage', async () => {
    const repo = createMemoryModerationRepository();
    repo.failMethod('appendAudit');
    await expect(repo.appendAudit(auditEntry(), NOW)).rejects.toThrow(/failed/);
    repo.failMethod('appendAudit', false);
    await expect(repo.appendAudit(auditEntry(), NOW)).resolves.toMatchObject({ id: 1 });
  });
});
