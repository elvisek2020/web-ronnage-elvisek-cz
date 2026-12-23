/**
 * M4.16 (docs/milestones/M4.16.md §3 rule 7): a skill from afar through the room: `skill_approach` before
 * the `path` of the same step, `null` when it is over, the late refusal with the seq of the request, again
 * after a reconnection, gone after a takeover.
 */
import type {
  CombatEventsMessage,
  PathMessage,
  SelfMessage,
  SitStateMessage,
  SkillApproachMessage,
  SkillRejectedMessage,
} from '@ronnage/protocol';
import { SIT_STAND_FIRST_I18N_KEY } from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  mobsOf,
  type Player,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';
import { DUMMY, DUMMY_AT, SKILL, SKILL_ZONE, skillContent } from './support-skills';

const ZONE = SKILL_ZONE.id;
let harness: RoomHarness;

beforeAll(async () => {
  const content = skillContent();
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({
      tokens,
      characters,
      zoneId: ZONE,
      content: {
        ...content,
        balance: {
          ...content.balance,
          skills: { ...content.balance.skills, approach_max_s: 4 },
        },
      },
      reconnectWindowS: 10,
    }),
  );
});
afterEach(async () => {
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

type Joined = Player & { self: number; character: CharacterRecord; dummy: number };

let names = 0;
async function enter(character: CharacterRecord): Promise<Joined> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  await eventually(() => expect(playerOf(player.room, entityId)).toBeDefined());
  let dummy = 0;
  await eventually(() => {
    dummy = mobsOf(player.room).find((mob) => mob.templateId === DUMMY.id && !mob.dead)?.id ?? 0;
    expect(dummy).toBeGreaterThan(0);
  }, 6000);
  return { ...player, self: entityId, character, dummy };
}
/** `distance` metres south of the dummy. */
function joinFrom(distance: number): Promise<Joined> {
  names += 1;
  return enter(
    harness.characters.add({
      name: `Chodec${names}`,
      zoneId: ZONE,
      x: DUMMY_AT.x,
      z: DUMMY_AT.z + distance,
    }),
  );
}
const strike = (player: Joined, seq: number): void =>
  player.room.send('skill_use', { skillId: SKILL.strike, targetId: player.dummy, seq });
const walks = (player: Player) =>
  player.log.all<SkillApproachMessage>('skill_approach').map(({ approach }) => approach);
const ends = (end: string) => counterValue(harness.deps.metrics.comfort.skillApproaches, { end });

describe('skill_approach (M4.16)', () => {
  it('announces the walk before its path, then the skill lands and the walk is over', async () => {
    const used = await ends('used');
    const player = await joinFrom(10);
    strike(player, 41);
    await player.log.next('skill_approach');
    await player.log.next('path');
    const order = player.log.messages.map(({ type }) => type);
    expect(order.indexOf('skill_approach')).toBeLessThan(order.indexOf('path'));
    expect(player.log.all<PathMessage>('path')[0]).toMatchObject({ seq: 41 });
    await eventually(() => {
      const hits = player.log
        .all<CombatEventsMessage>('combat_events')
        .flatMap((message) => message.events)
        .filter((event) => event.skill === SKILL.strike);
      expect(hits).toHaveLength(1);
    }, 6000);
    expect(walks(player)).toEqual([
      { skillId: SKILL.strike, targetId: player.dummy, seq: 41 },
      null,
    ]);
    expect(player.log.all('skill_rejected')).toEqual([]);
    expect(await ends('used')).toBe(used + 1);
    await player.room.leave();
  }, 20_000);

  it('own movement ends it silently, a walk that takes too long is refused with its seq', async () => {
    const player = await joinFrom(28);
    strike(player, 1);
    await player.log.next('skill_approach');
    player.room.send('move_to', { x: DUMMY_AT.x + 20, z: DUMMY_AT.z + 30, seq: 2 });
    await player.log.next('skill_approach', 2);
    expect(walks(player).at(-1)).toBeNull();
    expect(player.log.all('skill_rejected')).toEqual([]);
    player.room.send('stop', { seq: 3 });

    // 28 m at 5 m/s take longer than the 4 s of this content.
    strike(player, 4);
    await player.log.next('skill_approach', 4, 8000);
    expect(player.log.all<SkillRejectedMessage>('skill_rejected')).toEqual([
      {
        skillId: SKILL.strike,
        reason: 'out_of_range',
        i18nKey: 'error.skill_out_of_range',
        seq: 4,
      },
    ]);
    expect(walks(player)).toEqual([
      { skillId: SKILL.strike, targetId: player.dummy, seq: 1 },
      null,
      { skillId: SKILL.strike, targetId: player.dummy, seq: 4 },
      null,
    ]);
    await player.room.leave();
  }, 20_000);

  it('seated: stand up first, no walk', async () => {
    const player = await joinFrom(10);
    player.room.send('sit', { sit: true });
    await eventually(() =>
      expect(player.log.all<SitStateMessage>('sit_state').at(-1)?.sitting).toBe(true),
    );
    strike(player, 5);
    expect(await player.log.next<SkillRejectedMessage>('skill_rejected')).toEqual({
      skillId: SKILL.strike,
      reason: 'out_of_range',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
      seq: 5,
    });
    expect(walks(player)).toEqual([]);
    expect(player.log.all<SitStateMessage>('sit_state').at(-1)?.sitting).toBe(true);
    await player.room.leave();
  }, 20_000);

  it('goes on over a reconnection and is announced again; a takeover ends it', async () => {
    const player = await joinFrom(19);
    strike(player, 6);
    await player.log.next('path');
    const { reconnectionToken } = player.room;
    await player.room.leave(false);
    const room = await harness.colyseus.sdk.reconnect(reconnectionToken);
    const seen: SkillApproachMessage[] = [];
    room.onMessage('*', (type: string | number, payload: unknown) => {
      if (type === 'skill_approach') seen.push(payload as SkillApproachMessage);
    });
    await eventually(() =>
      expect(seen[0]?.approach).toEqual({
        skillId: SKILL.strike,
        targetId: player.dummy,
        seq: 6,
      }),
    );
    const cancelled = await ends('cancelled');
    const second = await enter(player.character);
    await eventually(async () => expect(await ends('cancelled')).toBe(cancelled + 1));
    expect(walks(second).filter((walk) => walk !== null)).toEqual([]);
    await second.room.leave();
  }, 20_000);
});
