/**
 * R2.2: the trace of the zone room, part 10: creatures that are people (docs/milestones/R2.md §14.2). Nothing of how they look or what they
 * shout goes over the wire; a beaten one is `dead` like every creature and leaves its scarf; the scarves go to somebody else than
 * who asked for them, without XP. What a band adds (the call) is tested in the simulation, not here.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { createTestSkill } from '@ronnage/sim/testing';
import { testMob } from './fixtures';
import { INV_ITEMS } from './support-room';
import { type Link, scene, type Trace } from './support-trace';
import { BETWEEN, KEEPER, TRACE_CONTENT, TRADER, withPreyAt } from './support-trace-world';

const CHAPTER = 'quest.trace_scarves';
const BELL = 'skill.trace_bell';
const CAMP = { x: 40, z: 50 };

const person = (name: string, more: Partial<ContentBundle['mobs'][string]>) =>
  ({
    ...testMob(`mob.trace_${name}`, {
      stats: { hp: 60, patk: 2, pdef: 0, atk_speed: 0.5, move_speed: 3 },
      ai: { type: 'aggressive', aggro_range: 5, leash_range: 30 },
    }),
    appearance: {
      model: 'person',
      color: '#4a4440',
      scale: 1,
      person: {
        class: 'class.warden',
        body: 'sturdy',
        hair: 'short',
        hair_color: 'black',
        skin_color: '#86715f',
        worn: {},
        scarf: '#6b645e',
        defeat: 'flee',
        calls: { fight: [{ text_key: 'mob_call.trace.call1' }] },
      },
    },
    drop_table: 'drop.trace_scarf',
    ...more,
  }) as ContentBundle['mobs'][string];
const STOKER = person('stoker', {});
const RINGER = person('ringer', { skills: [BELL] });

/** A pair of a camp, and the keeper who wants two of them beaten and two scarves brought to the trader. */
function withCamp(content: ContentBundle): ContentBundle {
  const { balance } = content;
  const pair = { ...content, mobs: { ...content.mobs, [STOKER.id]: STOKER, [RINGER.id]: RINGER } };
  return {
    ...withPreyAt(withPreyAt(pair, CAMP, STOKER.id), { x: CAMP.x, z: CAMP.z + 2 }, RINGER.id),
    drop_tables: {
      ...content.drop_tables,
      'drop.trace_scarf': {
        id: 'drop.trace_scarf',
        groups: [{ chance: 1, items: [{ item: INV_ITEMS.hide, weight: 1, min: 1, max: 1 }] }],
      },
    },
    skills: {
      ...content.skills,
      [BELL]: createTestSkill({
        id: BELL,
        castTimeS: 1,
        cooldownS: 5,
        rangeM: 8,
        interruptible: true,
        effects: [
          {
            kind: 'buff',
            on: 'self',
            modifiers: [{ stat: 'patk', factor: 1.5 }],
            duration_s: 2,
          },
        ],
      }),
    },
    balance: { ...balance, skills: { ...balance.skills, mob_use_chance: 1 } },
    quests: {
      ...content.quests!,
      quests: [
        ...content.quests!.quests,
        {
          id: CHAPTER,
          category: 'side',
          min_level: 1,
          giver: KEEPER,
          turn_in: TRADER,
          stages: [
            { objectives: [{ id: 'a', kind: 'talk', npc: TRADER }] },
            {
              objectives: [
                { id: 'b', kind: 'kill', mobs: [STOKER.id, RINGER.id], count: 2 },
                { id: 'c', kind: 'deliver', item: INV_ITEMS.hide, count: 2 },
              ],
            },
          ],
          rewards: { xp: 0, sp: 0, currency: 7 },
        },
      ],
    },
  };
}

async function talk(t: Trace, link: Link, npcId: string): Promise<void> {
  t.say(link, 'npc_interact', { npcId, seq: 1 });
  await t.step(4);
}

scene(
  'ashfolk',
  'two people of a camp: one rings a bell, both are beaten, their scarves pay a quest without XP at somebody else',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...BETWEEN, level: 5 }));
    await t.step(3);
    await talk(t, a, KEEPER);
    t.say(a, 'quest_accept', { npcId: KEEPER, questId: CHAPTER });
    await t.step(3);
    await talk(t, a, TRADER);
    t.say(a, 'move_to', { x: 43.5, z: 51, seq: 2, run: true });
    await t.until(a, 'combat_events', 60);
    const ringer = t.mob(RINGER.id);
    t.say(a, 'target', { entityId: ringer });
    // The whole cast and what it does to the one who rings.
    await t.step(18);
    for (const [seq, mob] of [ringer, t.mob(STOKER.id)].entries()) {
      t.say(a, 'attack', { entityId: mob, seq: 3 + seq });
      await t.until(a, 'xp_gain', 200);
    }
    // The scarves lie at its feet and are taken by themselves.
    await t.step(30);
    t.say(a, 'move_to', { ...BETWEEN, seq: 5 });
    await t.step(60);
    await talk(t, a, TRADER);
    t.say(a, 'quest_turn_in', { npcId: TRADER, questId: CHAPTER });
    await t.step(6);
    await t.leave(a);
    await t.step(3);
  },
  { deps: { content: withCamp(TRACE_CONTENT) } },
);
