/**
 * P1.2 SIGTERM drain (docs/milestones/P1.2.md §5.2 item 5, ADR 0026 §6): `gracefullyShutdown`
 * tells every client `server_notice {restarting}` and `error` 4010 before the close, and resolves
 * only after every character was saved with trigger `shutdown` (slow saves included).
 */
import {
  ERROR_CODES,
  type SelfMessage,
  SERVER_NOTICE_KEYS,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterStateUpdate, SaveCharacterResult } from '../src/characters/types';
import { OPEN_ZONE, testDeps, zoneContent } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  leftWith,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const ZONE = OPEN_ZONE.id;
/** Every save takes this long, so a shutdown that does not wait would be caught. */
const SAVE_DELAY_MS = 400;

let harness: RoomHarness;

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: zoneContent(OPEN_ZONE),
      maintenanceDrainTimeoutS: 5,
    }),
  );
  const { characters } = harness;
  const save = characters.saveState.bind(characters);
  characters.saveState = async (update: CharacterStateUpdate): Promise<SaveCharacterResult> => {
    await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS));
    return save(update);
  };
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

describe('ZoneRoom graceful shutdown (SIGTERM)', () => {
  it('announces the restart, sends 4010 and saves everyone before resolving', async () => {
    const a = harness.characters.add({ name: 'Ranni', zoneId: ZONE, x: 140, z: 150 });
    const b = harness.characters.add({ name: 'Vecerni', zoneId: ZONE, x: 160, z: 150 });
    const pa = await joinAs(harness, a);
    const pb = await joinAs(harness, b);
    const self = await pa.log.next<SelfMessage>('self');
    await pb.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(pa.room, self.entityId)).toBeDefined());
    // Walk a bit, so the saved position differs from the stored one.
    pa.room.send('move_to', { x: 146, z: 150, seq: 1 });
    await eventually(() => expect(playerOf(pa.room, self.entityId)?.x).toBeCloseTo(146, 1), 4000);

    const left = [leftWith(pa.room), leftWith(pb.room)];
    await harness.colyseus.server.gracefullyShutdown(false);

    // Resolved only after both leave saves finished (each took SAVE_DELAY_MS).
    expect(harness.characters.records.get(a.id)).toMatchObject({ version: 2 });
    expect(harness.characters.records.get(a.id)!.x).toBeCloseTo(146, 1);
    expect(harness.characters.records.get(b.id)).toMatchObject({ version: 2, x: 160 });
    expect(harness.characters.savesOf(a.id)).toMatchObject([{ leftWorld: true }]);
    expect(
      await counterValue(harness.deps.metrics.characterSaves, {
        trigger: 'shutdown',
        result: 'ok',
      }),
    ).toBe(2);
    await Promise.all(left);

    for (const player of [pa, pb]) {
      const types = player.log.messages.map((m) => String(m.type));
      const notice = types.lastIndexOf('server_notice');
      expect(notice).toBeGreaterThanOrEqual(0);
      expect(types.slice(notice)).toEqual(['server_notice', 'error']);
      expect(player.log.all<ServerNoticeMessage>('server_notice').at(-1)).toEqual({
        kind: 'restarting',
        i18nKey: SERVER_NOTICE_KEYS.restarting,
      });
      expect(player.log.all('error').at(-1)).toEqual(ERROR_CODES.maintenance);
    }
    expect(
      await counterValue(harness.deps.metrics.maintenanceNotices, { kind: 'restarting' }),
    ).toBe(1);
  }, 15_000);
});
