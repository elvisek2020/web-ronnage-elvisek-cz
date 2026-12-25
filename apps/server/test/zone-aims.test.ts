/**
 * R2.1: whom a creature fights (`MobState.targetId`) while it casts. A cast stops its auto-attack, and with 0 in the state `T`
 * („kdo na mě útočí“), `Tab`, the next attacker, the frame of the target and the bots took it for a creature that fights nobody,
 * for two seconds at every mark.
 */
import type { SelfMessage } from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDeps } from './fixtures';
import { eventually, joinAs, mobsOf, type RoomHarness, startRoomServer } from './support-room';
import { AT_BRUTE, BRUTE, TRACE_CONTENT, TRACE_ZONE_ID, withBrute } from './support-trace-world';

describe('whom a casting creature fights, in the room', () => {
  let harness: RoomHarness;
  beforeAll(async () => {
    harness = await startRoomServer(({ tokens, characters }) =>
      testDeps({
        tokens,
        characters,
        zoneId: TRACE_ZONE_ID,
        content: withBrute(TRACE_CONTENT),
      }),
    );
  });
  afterEach(() => harness.colyseus.cleanup());
  afterAll(() => harness.colyseus.shutdown());

  it('says it through the whole cast and after it', async () => {
    const character = harness.characters.add({ name: 'Alfa', zoneId: TRACE_ZONE_ID, ...AT_BRUTE });
    const player = await joinAs(harness, character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    const brute = () => mobsOf(player.room).find((mob) => mob.templateId === BRUTE.id);
    const seen: { casting: string; targetId: number }[] = [];
    player.room.onStateChange(() => {
      const mob = brute();
      if (mob) seen.push({ casting: mob.casting, targetId: mob.targetId });
    });
    // It begins, and it is over.
    await eventually(() => expect(seen.some(({ casting }) => casting !== '')).toBe(true), 8000);
    await eventually(() => expect(brute()?.casting).toBe(''), 4000);
    const from = seen.findIndex(({ targetId }) => targetId !== 0);
    expect(from).toBeGreaterThanOrEqual(0);
    expect(new Set(seen.slice(from).map(({ targetId }) => targetId))).toEqual(new Set([entityId]));
  }, 20_000);
});
