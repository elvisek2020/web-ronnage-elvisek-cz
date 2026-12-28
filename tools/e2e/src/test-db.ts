/**
 * M6.3: what no message, GM command or CLI can do for a test character: give it a level (R2.2: a past). Writes
 * straight into the TEST database of the stack (`RONNAGE_E2E_DATABASE_URL`, else `DATABASE_URL`), only for
 * a character the scenario has just created and which is not in the zone. `pg` comes from the server
 * package, so the E2E package needs no dependency of its own. Never prints the URL.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { check, E2eError } from './assert';
import { E2E_DATABASE_URL_ENV } from './chat';

interface PgClient {
  connect(): Promise<void>;
  query(sql: string, values: readonly unknown[]): Promise<{ rowCount: number | null }>;
  end(): Promise<void>;
}

/** Sets the level of an offline character (XP inside the level 0; HP and MP fill at the join). */
export const setCharacterLevel = (characterId: string, level: number): Promise<void> =>
  updateCharacter(characterId, 'level = $2, xp = 0, hp = 99999, mp = 99999', [level]);

/** M4.18: also where it stands when it joins. */
export const setCharacterPlace = (
  characterId: string,
  { level, x, z }: { level: number; x: number; z: number },
): Promise<void> =>
  updateCharacter(characterId, 'level = $2, xp = 0, hp = 99999, mp = 99999, x = $3, z = $4', [
    level,
    x,
    z,
  ]);

/** R3: skill points of a fresh offline character: nobody hunts an hour for the price of a button here. */
export const setSkillPoints = (characterId: string, sp: number): Promise<void> =>
  updateCharacter(characterId, 'sp = $2', [sp]);

/** R2.2: quests a fresh offline character has behind it, already paid: a scenario of a late chapter does not play the story. */
export const setQuestsDone = (characterId: string, questIds: readonly string[]): Promise<void> =>
  changeRows(
    `INSERT INTO character_quest_done (character_id, quest_id, period, xp, sp, xp_applied, tx_id)
     SELECT $1, quest, '', 0, 0, true, gen_random_uuid() FROM unnest($2::text[]) AS quest`,
    [characterId, questIds],
    questIds.length,
  );

/** A waystone a fresh offline character has stood at. */
export const teachWaystone = (characterId: string, id: string): Promise<void> =>
  changeRows(
    `INSERT INTO character_discovery (character_id, zone_id, kind, ref_id)
     VALUES ($1, 'zone.greenhollow', 'waystone', $2)`,
    [characterId, id],
    1,
  );

const updateCharacter = (
  characterId: string,
  set: string,
  values: readonly number[],
): Promise<void> =>
  changeRows(`UPDATE character SET ${set} WHERE id = $1`, [characterId, ...values], 1);

/** One statement about a character of the scenario (`$1`). */
async function changeRows(sql: string, values: readonly unknown[], rows: number): Promise<void> {
  const connectionString =
    process.env[E2E_DATABASE_URL_ENV]?.trim() || process.env.DATABASE_URL?.trim();
  check(
    connectionString,
    `the test database is unknown: set ${E2E_DATABASE_URL_ENV} (tools/e2e/.env.example)`,
  );
  const server = createRequire(
    fileURLToPath(new URL('../../../apps/server/package.json', import.meta.url)),
  );
  const { Client } = server('pg') as {
    Client: new (options: { connectionString: string }) => PgClient;
  };
  const client = new Client({ connectionString });
  try {
    await client.connect();
    const { rowCount } = await client.query(sql, values);
    check(
      rowCount === rows,
      `character ${String(values[0])}: ${String(rowCount)} rows changed, expected ${rows}`,
    );
  } catch (error) {
    if (error instanceof E2eError) throw error;
    const { code } = error as { code?: string };
    throw new E2eError(
      `the test database refused the change (${code ?? 'unknown error'}): check ${E2E_DATABASE_URL_ENV}`,
    );
  } finally {
    await client.end().catch(() => {});
  }
}
