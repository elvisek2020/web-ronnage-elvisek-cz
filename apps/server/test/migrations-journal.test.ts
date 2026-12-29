/**
 * Shape of the Drizzle migration folder after the parallel M5 / P1.2 / M7 work (docs/CONTRACTS.md
 * "Migration order after the M5 merge"; M7 appends 0009 after both). drizzle-orm applies a journal entry only when its `when`
 * is greater than the `created_at` of the last applied migration, so the journal must be ordered
 * by both `idx` and `when`; the snapshots must form one `prevId` chain (otherwise the next
 * `db:generate` would diff against the wrong parent); and 0008 must be safe to run again on a
 * database that applied the P1.2-only 0008 before 0007 existed there.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BUCKLE_WIRE_LIMITS,
  EQUIP_SLOTS,
  EVENT_KINDS,
  INVENTORY_REASONS,
  SKILL_PROTOCOL_LIMITS,
} from '@ronnage/protocol';
import { FIRST_SKILLS } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { GUEST_PASSWORD_HASH } from '../src/guests/types';

const DIR = fileURLToPath(new URL('../drizzle', import.meta.url));

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

const journal = JSON.parse(readFileSync(`${DIR}/meta/_journal.json`, 'utf8')) as {
  entries: JournalEntry[];
};
const snapshot = (idx: number) =>
  JSON.parse(readFileSync(`${DIR}/meta/${String(idx).padStart(4, '0')}_snapshot.json`, 'utf8')) as {
    id: string;
    prevId: string;
    tables: Record<string, unknown>;
  };

describe('drizzle migration journal', () => {
  it('orders the entries by idx and strictly by when, each with its SQL file', () => {
    journal.entries.forEach((entry, i) => {
      expect(entry.idx).toBe(i);
      expect(entry.tag.startsWith(String(i).padStart(4, '0'))).toBe(true);
      expect(existsSync(`${DIR}/${entry.tag}.sql`)).toBe(true);
      if (i > 0) expect(entry.when).toBeGreaterThan(journal.entries[i - 1]!.when);
    });
    expect(journal.entries.slice(7).map((e) => e.tag)).toEqual([
      '0007_m5_inventory',
      '0008_p1_2_maintenance_telemetry',
      '0009_m7_character_hotbar',
      // M5.1 (ADR 0033): event_run, event_request, ledger reason `event_reward`.
      '0010_m5_1_events',
      // M4.10 (ADR 0036): hotbar rows of type `item`.
      '0011_m4_10_hotbar_items',
      // M6.2 (ADR 0040): character_discovery.
      '0012_m6_2_discovery',
      // M4.11 (ADR 0042): character.deleted_at, name key unique among live characters only.
      '0013_m4_11_character_delete',
      // M6 (ADR 0050): ledger reasons of NPC trades and of M6.1 quest rewards.
      '0014_m6_shop',
      // M6.1 (ADR 0051): character_quest, character_quest_done.
      '0015_m6_1_quests',
      // M4.16 (ADR 0055, 0056): account_setting, bug_report.performance, old default bars stored.
      '0016_m4_16_account_settings',
      // M4.19 (ADR 0064): account.kind, bot_profile, bot_control, bot_load_run.
      '0017_m4_19_bots',
      // M6.5 (ADR 0083): item_chest, `chest_id` of things and ledger rows, three ledger reasons.
      '0018_m6_5_chests',
      // R2.1: 20 places of the action bar, character.skills_offered.
      '0019_r2_hotbar_pages',
      // R2.3: event_chain, event_run.kind `chain` with its step.
      '0020_r2_3_event_chain',
      // R3: character.answer, character.answer_rank.
      '0021_r3_answers',
      // P1: `character_discovery.kind` takes `find`.
      '0022_p1_tide_finds',
      // V3: character_buckle, ledger reason `temper`.
      '0023_v3_buckles',
      // G1: account.kind `guest`, claims of verification links, guest_control.
      '0024_guests',
      // P6: character.answer_rank up to 6.
      '0025_p6_ranks',
      '0026_kotvin_known',
      '0027_report_view',
    ]);
    // The local P1.2/M5 dev databases recorded 0008 with this `created_at`: 0009 must be later.
    expect(journal.entries[9]!.when).toBeGreaterThan(1797886772477);
  });

  it('chains the snapshots and the last one holds the M5, P1.2 and M7 tables', () => {
    for (let i = 1; i < journal.entries.length; i++) {
      expect(snapshot(i).prevId).toBe(snapshot(i - 1).id);
    }
    const last = snapshot(journal.entries.length - 1);
    for (const table of [
      'public.item_instance',
      'public.item_ledger',
      'public.loot_claim',
      'public.maintenance_window',
      'public.telemetry_heat',
      'public.character_hotbar',
      'public.event_run',
      'public.event_request',
      // M6.2
      'public.character_discovery',
      // M6.1
      'public.character_quest',
      'public.character_quest_done',
      // M6.5
      'public.item_chest',
      // R2.3
      'public.event_chain',
      // V3
      'public.character_buckle',
      // G1
      'public.guest_control',
    ]) {
      expect(last.tables).toHaveProperty([table]);
    }
  });

  it('has every table counted by the restore test of the backups, or a reason why not', () => {
    const script = readFileSync(
      fileURLToPath(new URL('../../../ops/backup/restore-test.sh', import.meta.url)),
      'utf8',
    );
    const counted = /^TABLES='([^']+)'$/m.exec(script)![1]!.split(' ');
    // Queues, notes that expire and what the operators keep: no player loses anything he has with them.
    const others = [
      'public.account_block',
      'public.account_sanction',
      'public.event_request',
      'public.gm_audit',
      'public.loot_claim',
      'public.maintenance_window',
      'public.player_report',
      'public.telemetry_heat',
    ];
    expect(new Set(counted).size).toBe(counted.length);
    expect([...counted, ...others].sort()).toEqual(
      [
        'drizzle.__drizzle_migrations',
        ...Object.keys(snapshot(journal.entries.length - 1).tables),
      ].sort(),
    );
  });

  it('0008 only creates objects IF NOT EXISTS (it re-runs on the local P1.2 dev database)', () => {
    const sql = readFileSync(`${DIR}/0008_p1_2_maintenance_telemetry.sql`, 'utf8');
    const statements = sql
      .split('--> statement-breakpoint')
      .map((s) =>
        s
          .split('\n')
          .filter((line) => !line.startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((s) => s.length > 0);
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(statement).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS /);
    }
  });

  it('keeps the hand-written append-only triggers of 0006 and 0007', () => {
    expect(readFileSync(`${DIR}/0007_m5_inventory.sql`, 'utf8')).toContain(
      'CREATE TRIGGER "item_ledger_no_update_delete"',
    );
    expect(readFileSync(`${DIR}/0006_m4_7_chat_moderation.sql`, 'utf8')).toMatch(
      /CREATE TRIGGER "gm_audit_/,
    );
  });

  it('0013 soft-deletes characters with a partial unique index of live name keys (M4.11)', () => {
    const sql = readFileSync(`${DIR}/0013_m4_11_character_delete.sql`, 'utf8');
    expect(sql).toContain('ADD COLUMN "deleted_at" timestamp with time zone');
    expect(sql).toContain('DROP INDEX "character_name_key_uq"');
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX "character_name_key_live_uq" ON "character" USING btree \("name_key"\) WHERE "character"\."deleted_at" IS NULL/,
    );
    // Nothing is deleted or rewritten by the migration (history stays).
    expect(sql).not.toMatch(/^\s*(DELETE|UPDATE|TRUNCATE)\b/im);
    const last = snapshot(journal.entries.length - 1) as unknown as {
      tables: Record<
        string,
        { columns: Record<string, unknown>; indexes: Record<string, unknown> }
      >;
    };
    expect(last.tables['public.character']?.columns).toHaveProperty(['deleted_at']);
    expect(last.tables['public.character']?.indexes).toHaveProperty(['character_name_key_live_uq']);
    expect(last.tables['public.character']?.indexes).not.toHaveProperty(['character_name_key_uq']);
  });

  it('0018 is additive and never checks the old ledger again (M6.5)', () => {
    const sql = readFileSync(`${DIR}/0018_m6_5_chests.sql`, 'utf8');
    const touched = [...sql.matchAll(/(?:CREATE|ALTER) TABLE "([a-z_]+)"/g)].map((m) => m[1]);
    expect(new Set(touched)).toEqual(new Set(['item_chest', 'item_instance', 'item_ledger']));
    // Only the two checks that get wider are replaced; no row is written or deleted.
    expect(sql).not.toMatch(/^\s*(DELETE|UPDATE|TRUNCATE|INSERT|DROP)\b/im);
    expect([...sql.matchAll(/ DROP (?!NOT NULL)([^;]+);/g)].map((m) => m[1])).toEqual([
      'CONSTRAINT "item_instance_slot_ck"',
      'CONSTRAINT "item_ledger_reason_ck"',
    ]);
    expect(sql).toMatch(
      /ADD CONSTRAINT "item_ledger_reason_ck" CHECK \(.*'chest_move'\)\) NOT VALID;/,
    );
    expect(sql.match(/NOT VALID;/g)).toHaveLength(1);
  });

  it('0019 only widens: a new column with a default and a wider check (R2.1)', () => {
    const sql = readFileSync(`${DIR}/0019_r2_hotbar_pages.sql`, 'utf8');
    const statements = sql
      .replace(/^--.*$/gm, '')
      .split(/;(?:--> statement-breakpoint)?/)
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '');
    expect(statements).toEqual([
      'ALTER TABLE "character_hotbar" DROP CONSTRAINT "character_hotbar_slot_ck"',
      // An older server creates characters without naming it; the first skills lie on every default bar.
      `ALTER TABLE "character" ADD COLUMN "skills_offered" smallint DEFAULT ${FIRST_SKILLS} NOT NULL`,
      `ALTER TABLE "character_hotbar" ADD CONSTRAINT "character_hotbar_slot_ck" CHECK ("character_hotbar"."slot" >= 0 and "character_hotbar"."slot" < ${SKILL_PROTOCOL_LIMITS.maxHotbarSlots})`,
    ]);
  });

  it('0020 adds a table and only widens event_run (R2.3)', () => {
    const sql = readFileSync(`${DIR}/0020_r2_3_event_chain.sql`, 'utf8');
    const statements = sql
      .replace(/^--.*$/gm, '')
      .split(/;(?:--> statement-breakpoint)?/)
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '');
    expect(statements[0]).toMatch(/^CREATE TABLE "event_chain" \(/);
    expect(statements.slice(1)).toEqual([
      'ALTER TABLE "event_run" DROP CONSTRAINT "event_run_kind_ck"',
      // Nullable: an older server inserts its rows without naming it.
      'ALTER TABLE "event_run" ADD COLUMN "step" text',
      `ALTER TABLE "event_run" ADD CONSTRAINT "event_run_kind_ck" CHECK ("event_run"."kind" in (${EVENT_KINDS.map((kind) => `'${kind}'`).join(', ')}))`,
    ]);
  });

  it('0023 adds a table and one ledger reason and never checks the old ledger again (V3)', () => {
    const sql = readFileSync(`${DIR}/0023_v3_buckles.sql`, 'utf8');
    const statements = sql
      .replace(/^--.*$/gm, '')
      .split(/;(?:--> statement-breakpoint)?/)
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '');
    expect(statements).toHaveLength(4);
    expect(statements[0]).toMatch(/^CREATE TABLE "character_buckle" \(/);
    expect(statements[0]).toContain('PRIMARY KEY("character_id","slot")');
    expect(statements[0]).toContain(`between 1 and ${BUCKLE_WIRE_LIMITS.maxSteps})`);
    expect(statements[0]).toContain(`in (${EQUIP_SLOTS.map((slot) => `'${slot}'`).join(', ')})`);
    expect(statements[1]).toBe('ALTER TABLE "item_ledger" DROP CONSTRAINT "item_ledger_reason_ck"');
    expect(statements[2]).toMatch(/^ALTER TABLE "character_buckle" ADD CONSTRAINT .* FOREIGN KEY/);
    expect(statements[3]).toBe(
      `ALTER TABLE "item_ledger" ADD CONSTRAINT "item_ledger_reason_ck" CHECK ("item_ledger"."reason" in (${INVENTORY_REASONS.map((reason) => `'${reason}'`).join(', ')})) NOT VALID`,
    );
  });

  it('0024 adds the door and two nullable columns, and holds a guest without a password (G1)', () => {
    const sql = readFileSync(`${DIR}/0024_guests.sql`, 'utf8');
    const statements = sql
      .replace(/^--.*$/gm, '')
      .split(/;(?:--> statement-breakpoint)?/)
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '');
    expect(statements[0]).toMatch(/^CREATE TABLE "guest_control" \(/);
    expect(statements.slice(1)).toEqual([
      'ALTER TABLE "account" DROP CONSTRAINT "account_kind_ck"',
      // Nullable: an older server issues its links without naming them.
      'ALTER TABLE "email_verification_token" ADD COLUMN "claim_email" text',
      'ALTER TABLE "email_verification_token" ADD COLUMN "claim_password_hash" text',
      `CREATE INDEX "account_guest_created_at_idx" ON "account" USING btree ("created_at") WHERE "account"."kind" = 'guest'`,
      `ALTER TABLE "account" ADD CONSTRAINT "account_guest_ck" CHECK ("account"."kind" <> 'guest' or ("account"."role" = 'player' and "account"."password_hash" = '${GUEST_PASSWORD_HASH}' and "account"."email_verified_at" is null))`,
      `ALTER TABLE "account" ADD CONSTRAINT "account_kind_ck" CHECK ("account"."kind" in ('player', 'bot', 'guest'))`,
      'ALTER TABLE "email_verification_token" ADD CONSTRAINT "email_verification_token_claim_ck" CHECK (("email_verification_token"."claim_email" is null) = ("email_verification_token"."claim_password_hash" is null))',
    ]);
  });

  it('0015 only adds the two quest tables (M6.1)', () => {
    const sql = readFileSync(`${DIR}/0015_m6_1_quests.sql`, 'utf8');
    const touched = [...sql.matchAll(/(?:CREATE|ALTER) TABLE "([a-z_]+)"/g)].map((m) => m[1]);
    expect(new Set(touched)).toEqual(new Set(['character_quest', 'character_quest_done']));
    expect(sql).not.toMatch(/^\s*(DROP|DELETE|UPDATE|TRUNCATE|INSERT)\b/im);
    // The primary key is what makes a completion happen once per quest and day.
    expect(sql).toContain('PRIMARY KEY("character_id","quest_id","period")');
  });
});
