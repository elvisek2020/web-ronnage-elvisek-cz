/**
 * All bots start again at once (docs/modules/bots.md, „Začít znovu“): what thirty beginners do to the land around
 * Lipovec. The minds and the world are real, the server is a stand-in: straight walks, fights of a fixed length, no
 * players, no quests. `BOTS_HOURS=6` makes the run longer and prints how they spread.
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseContentBundle } from '@ronnage/content-schema';
import { seededRandom } from '@ronnage/loadtest/kit';
import { describe, expect, it } from 'vitest';
import { Commons } from '../src/life/commons';
import { type Creature, LifeMind, type Sight } from '../src/life/mind';
import { distance, LifeWorld } from '../src/life/world';

const BUNDLE = fileURLToPath(new URL('../../../content/dist/content.bundle.json', import.meta.url));
const HOURS = Number(process.env.BOTS_HOURS ?? 0.75);
const BOTS = 30;
const STEP_MS = 500;
const FIGHT_MS = 9_000;
const SEEN_M = 48;
const standing = (): Sight['walk'] => 'none';

describe.skipIf(!existsSync(BUNDLE))('everybody starts again', () => {
  const content = parseContentBundle(JSON.parse(readFileSync(BUNDLE, 'utf8')));
  const zoneId = content.classes['class.warden']!.starting_zone;
  const life = content.bots!.life;
  const { xp_to_next: xpToNext } = content.balance.progression;

  function run(rules: typeof life) {
    const world = new LifeWorld(content, zoneId, rules);
    /** Grounds a person of the first level hunts on. */
    const first = world.grounds.filter((g) => (g.level ?? 9) <= life.beginners!.level);
    const isIn = (ground: (typeof first)[number], at: { x: number; z: number }) =>
      Math.abs(at.x - ground.x) <= ground.halfW && Math.abs(at.z - ground.z) <= ground.halfD;
    const commons = new Commons();
    const random = seededRandom(3);
    const herd: (Creature & { respawnMs: number; aliveAtMs: number; xp: number })[] = [];
    for (const ground of world.grounds) {
      const spawn = content.zones[zoneId]!.spawns.find(
        (s) => 'center' in s && s.center.x === ground.x && s.center.z === ground.z,
      );
      const mob =
        (spawn && content.mobs[spawn.mob]) ??
        Object.values(content.mobs).find((m) => m.rank === 'normal' && m.level === ground.level);
      if (!mob || ground.level === null || ground.level > 9) continue;
      for (let i = 0; i < (spawn?.count ?? 5); i++) {
        const at = world.spotIn(ground, random);
        if (!at) continue;
        herd.push({
          ...at,
          ...{ id: herd.length + 1000, templateId: mob.id, level: mob.level, dead: false },
          ...{ hurt: false, targetId: 0, special: false, burning: false },
          ...{ respawnMs: mob.respawn_s * 1000, aliveAtMs: 0, xp: mob.xp },
        });
      }
    }
    const small = herd.filter((c) => c.level <= life.beginners!.level);
    const start = world.grid.spawn;
    const bots = Array.from({ length: BOTS }, (_, slot) => ({
      // One by one, as the service lets them in.
      joinsMs: slot * 22_500,
      mind: new LifeMind(
        {
          ...{ slot, world, commons, regions: () => [], questSteps: () => [] },
          random: seededRandom(100 + slot),
        },
        slot * 22_500,
      ),
      own: {
        ...{ id: slot + 1, x: start.x, z: start.z, level: 1 },
        dead: false,
        sitting: false,
        hp: 1,
      },
      xp: 0,
      to: null as { x: number; z: number; mps: number } | null,
      walk: standing(),
      prey: null as (typeof herd)[number] | null,
      fightEndsMs: 0,
    }));
    let busiest = 0;
    let quietest = first.length;
    let fewestFree = 1;
    const spread: string[] = [];
    for (let nowMs = 0; nowMs < HOURS * 3_600_000; nowMs += STEP_MS) {
      for (const c of herd)
        if (c.dead && nowMs >= c.aliveAtMs)
          Object.assign(c, { dead: false, hurt: false, targetId: 0 });
      const hunters: { x: number; z: number }[] = [];
      for (const bot of bots) {
        if (nowMs < bot.joinsMs) continue;
        const { own, prey } = bot;
        const target = prey ?? bot.to;
        if (target) {
          const away = distance(own, target);
          const step = ((prey ? 9 : bot.to!.mps) * STEP_MS) / 1000;
          if (away <= step + (prey ? 2 : 0)) {
            if (prey) {
              if (!prey.hurt) Object.assign(prey, { hurt: true, targetId: own.id });
              if (bot.fightEndsMs === 0) bot.fightEndsMs = nowMs + FIGHT_MS;
            } else {
              Object.assign(own, { x: bot.to!.x, z: bot.to!.z });
              bot.to = null;
              bot.walk = 'arrived';
            }
          } else {
            own.x += ((target.x - own.x) / away) * step;
            own.z += ((target.z - own.z) / away) * step;
          }
        }
        if (prey && bot.fightEndsMs > 0 && nowMs >= bot.fightEndsMs) {
          Object.assign(prey, { dead: true, targetId: 0, aliveAtMs: nowMs + prey.respawnMs });
          bot.prey = null;
          bot.fightEndsMs = 0;
          bot.xp += prey.xp;
          while (bot.xp >= (xpToNext[own.level - 1] ?? Infinity))
            bot.xp -= xpToNext[own.level++ - 1]!;
        }
        const intent = bot.mind.tick({
          ...{ nowMs, own, drops: [], casting: false, talk: 'over', errand: false },
          ...{ invasion: null, better: null, draught: null, walk: bot.walk },
          others: bots
            .filter((other) => other !== bot && nowMs >= other.joinsMs)
            .map(({ own: { id, x, z }, prey: aim }) => ({
              id,
              x,
              z,
              bot: true,
              dead: false,
              targetId: aim?.id ?? 0,
            })),
          creatures: herd.filter(
            (c) => Math.abs(c.x - own.x) < SEEN_M && Math.abs(c.z - own.z) < SEEN_M,
          ),
          target: bot.prey?.id ?? null,
        });
        if (intent?.do === 'go') {
          bot.to = { x: intent.x, z: intent.z, mps: intent.run ? 9 : 5 };
          bot.walk = 'going';
        } else if (intent?.do === 'attack') {
          bot.prey = herd.find((c) => c.id === intent.id) ?? null;
          bot.to = null;
          bot.walk = 'none';
        } else if (intent?.do === 'halt') {
          bot.prey = bot.to = null;
          bot.walk = 'none';
        } else if (intent?.do === 'sit' || intent?.do === 'stand')
          own.sitting = intent.do === 'sit';
        if (bot.mind.activity === 'hunt' && first.some((g) => isIn(g, own))) hunters.push(own);
      }
      busiest = Math.max(busiest, hunters.length);
      const quiet = first.filter((ground) => !hunters.some((at) => isIn(ground, at))).length;
      quietest = Math.min(quietest, quiet);
      const free = small.filter((c) => !c.dead && !c.hurt).length / small.length;
      fewestFree = Math.min(fewestFree, free);
      if (nowMs % 1_800_000 === 0 && nowMs > 0) {
        const levels = bots.map(({ own }) => own.level).sort((a, b) => a - b);
        const near = bots.filter(({ own }) => distance(own, start) < 170).length;
        spread.push(
          `${nowMs / 3_600_000} h: ${near} near Lipovec, hunting ${hunters.length}, quiet grounds ${quiet} of ${first.length}, levels ${levels.join(' ')}`,
        );
      }
    }
    return { busiest, quietest, fewestFree, small: small.length, spread };
  }

  it('only a few hunt where people start, and most creatures there stay free', () => {
    const { busiest, quietest, fewestFree, small, spread } = run(life);
    if (process.env.BOTS_HOURS) {
      const { beginners: _, ...without } = life;
      // eslint-disable-next-line no-console -- the numbers of docs/modules/bots.md
      console.log(
        small,
        { busiest, quietest, fewestFree },
        spread,
        'without the limit',
        run(without),
      );
    }
    expect(small).toBeGreaterThan(50);
    // Without the limit: 26 at a time, 3 grounds of 20 without a bot. Somebody on his way may cross one more.
    expect(busiest).toBeLessThanOrEqual(life.beginners!.hunters + 3);
    expect(quietest).toBeGreaterThanOrEqual(7);
    expect(fewestFree).toBeGreaterThan(0.85);
  }, 60_000);
});
