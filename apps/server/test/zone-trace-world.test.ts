/**
 * M4.20 step R1: the trace of the zone room, part 2: fights, travelling, burning ground and the invasion (see
 * zone-trace.test.ts).
 */
import { scene } from './support-trace';
import {
  AT_DUMMY,
  AT_PREY,
  AT_STONE,
  BEFORE_FIRE,
  BETWEEN,
  DRILL,
  DUMMY,
  FAR_STONE,
  PREY,
  RAIDER,
} from './support-trace-world';
import { INV_ITEMS } from './support-room';
import { SKILL } from './support-skills';

scene(
  'fight',
  'a kill with a new level, loot from the ground, skills, a draught, sitting and keys',
  async (t) => {
    const a = await t.join(t.character('Alfa', { ...AT_PREY, xp: 95 }));
    const b = await t.join(t.character('Beta', { x: 78, z: 60 }));
    await t.step(3);
    t.say(a, 'set_auto_loot', { on: false });
    t.say(a, 'target', { entityId: t.mob(PREY.id) });
    t.say(a, 'attack', { entityId: t.mob(PREY.id), seq: 1 });
    await t.until(a, 'level_up');
    await t.step(2);
    t.say(a, 'loot_pickup_nearest', { seq: 2 });
    await t.step(3);
    t.say(a, 'item_use', { instanceId: t.item(a, INV_ITEMS.draught) });
    t.say(a, 'item_move', { from: 'bag:1', to: 'bag:5' });
    await t.step(3);
    t.say(a, 'sit', { sit: true });
    await t.step(24);
    t.say(a, 'sit', { sit: true });
    await t.step(2);
    t.say(a, 'steer', { angle: 16384, seq: 3 });
    t.say(a, 'sit', { sit: false });
    await t.step(2);
    t.say(a, 'steer', { angle: 16384, seq: 4, run: true });
    await t.step(4);
    t.say(a, 'steer', { angle: null, seq: 5 });
    await t.step(2);
    // Too far: Beta walks into range first, and Alfa's selected target shows the slowing.
    t.say(a, 'target', { entityId: t.mob(DUMMY.id) });
    t.say(b, 'skill_use', { skillId: SKILL.guard, seq: 1 });
    await t.step(12);
    t.say(b, 'move_to', { x: 60, z: 60, seq: 2 });
    await t.step(12);
    t.say(b, 'skill_use', { skillId: SKILL.slow, targetId: t.mob(DUMMY.id), seq: 3 });
    await t.step(12);
    t.say(b, 'skill_use', { skillId: SKILL.late, seq: 4 });
    t.say(b, 'respawn', {});
    t.say(b, 'item_destroy', { instanceId: t.item(b, INV_ITEMS.axe) });
    await t.step(3);
    await t.leave(b);
    await t.step(3);
  },
);

scene(
  'travel',
  'a stone is found, a channel is interrupted, taken over, finished and cools down',
  async (t) => {
    const alfa = t.character('Alfa', { x: 24, z: 66 });
    const a = await t.join(alfa);
    await t.step(2);
    t.spoil('discoveries.add', { error: 'database unavailable' });
    t.say(a, 'move_to', { ...FAR_STONE, seq: 1 });
    await t.step(36);
    await t.autosave();
    t.say(a, 'waystone_travel', { to: 'home', seq: 2 });
    await t.step(5);
    t.say(a, 'move_to', { x: 21, z: 80, seq: 3 });
    await t.step(8);
    t.say(a, 'waystone_travel', { to: 'home', seq: 4 });
    await t.step(5);
    const again = await t.join(alfa);
    await t.step(3);
    t.say(again, 'waystone_travel', { to: 'home', seq: 1 });
    await t.step(23);
    t.say(again, 'waystone_travel', { to: 'far', seq: 2 });
    // One a second: this one is dropped with an answer.
    t.say(again, 'waystone_travel', { to: 'far', seq: 2 });
    await t.step(12);
    t.say(again, 'waystone_travel', { to: 'nowhere', seq: 3 });
    await t.step(2);
  },
);

scene(
  'hazard',
  'burning ground: whoever is away or has just come back is safe, the others burn to death',
  async (t) => {
    const alfa = t.character('Alfa', BEFORE_FIRE);
    const a = await t.join(alfa);
    await t.join(t.character('Beta', { x: 76, z: 15 }));
    await t.step(3);
    t.say(a, 'move_to', { x: 84, z: 15, seq: 1 });
    await t.step(16);
    await t.drop(a);
    await t.step(8);
    const back = await t.back(a);
    await t.step(6);
    t.say(back, 'move_to', { x: 84, z: 17, seq: 1 });
    await t.until(back, 'died', 80);
    await t.step(3);
    const window = await t.join(alfa);
    await t.step(2);
    t.say(window, 'respawn', {});
    await t.step(3);
  },
);

scene(
  'invasion',
  'an invasion with XP times two; the reward of a dropped fighter waits for the next self',
  async (t) => {
    const chief = t.character('Spravce', { x: 48, z: 40 });
    t.moderation.setRole(chief.accountId, 'admin');
    const staff = await t.join(chief);
    const alfa = t.character('Alfa', { x: 60, z: 40 });
    const beta = t.character('Beta', { x: 61, z: 42 });
    const a = await t.join(alfa);
    const b = await t.join(beta);
    await t.step(3);
    t.say(staff, 'gm_command', { cmd: 'event_xp', factor: 2 });
    await t.step(6);
    t.say(staff, 'gm_command', { cmd: 'event_start', eventId: DRILL });
    await t.step(14);
    const late = await t.join(t.character('Cyril', BETWEEN));
    await t.step(2);
    // One raider each; the drop comes between the last blow and the reward.
    t.say(a, 'attack', { entityId: t.mob(RAIDER.id), seq: 1 });
    t.say(b, 'attack', { entityId: t.mob(RAIDER.id, 1), seq: 1 });
    await t.until(a, 'xp_gain', 60);
    await t.drop(a);
    await t.until(b, 'event_reward', 80);
    await t.step(3);
    await t.back(a);
    await t.step(12);
    t.say(staff, 'gm_command', { cmd: 'event_xp', factor: null });
    await t.step(2);
    await t.leave(late);
    await t.step(2);
  },
);

scene(
  'travel-by-staff',
  'staff jump to a stone, summon a player, and the role is taken away',
  async (t) => {
    const chief = t.character('Spravce', AT_STONE);
    t.moderation.setRole(chief.accountId, 'gm');
    const staff = await t.join(chief);
    const a = await t.join(t.character('Alfa', AT_DUMMY));
    await t.step(3);
    t.say(a, 'attack', { entityId: t.mob(DUMMY.id), seq: 1 });
    await t.step(3);
    t.say(staff, 'gm_command', { cmd: 'travel', zoneId: 'zone.test_meadow', waystone: 'far' });
    await t.step(6);
    t.say(staff, 'gm_command', { cmd: 'summon', target: 'Alfa' });
    await t.step(6);
    t.say(staff, 'gm_command', { cmd: 'maintenance_announce', inS: 60 });
    await t.step(6);
    t.moderation.setRole(chief.accountId, 'player');
    t.say(staff, 'gm_command', { cmd: 'who' });
    await t.step(3);
  },
);
