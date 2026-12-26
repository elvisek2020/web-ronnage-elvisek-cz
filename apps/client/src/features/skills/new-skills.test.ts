import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkillClientState } from '../../skills/skill-state';
import { TEST_SKILL_CATALOG } from '../../skills/catalog';
import { createNewSkills } from './new-skills';

const SIX = ['heavy_blow', 'iron_skin', 'spark_rune', 'ward_rune', 'battle_cry', 'second_wind'].map(
  (id) => `skill.${id}`,
);

function setup() {
  const world = { ready: false, area: false };
  const said: string[] = [];
  const state = new SkillClientState(
    { ...TEST_SKILL_CATALOG, hotbarSlots: 20, classes: { 'class.warden': SIX } },
    'class.warden',
  );
  const hud = {
    element: { querySelector: () => (world.area ? {} : null) },
    combat: { setSkillContext: () => {} },
    showNotice: (key: string) => said.push(key),
  };
  const fresh = createNewSkills(
    {
      hud: hud as never,
      notice: (key: string) => said.push(key),
      ready: () => world.ready,
      t: (key: string) => key,
    },
    state,
    { afterMoment: (run) => run() },
    () => ({ slots: [], page: null }),
    (place) => place,
  );
  /** Frames of `ms`. */
  const pass = (ms: number) => {
    for (let at = 0; at < ms; at += 50) {
      vi.advanceTimersByTime(50);
      fresh.check();
    }
  };
  return { fresh, world, said, pass };
}

describe('the notice of a new skill', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the end of the loading screen and of the name of the area, both stand in the same place', () => {
    const { fresh, world, said, pass } = setup();
    fresh.arrived([{ skillId: 'skill.second_wind', place: 10 }]);
    pass(1000);
    world.ready = true;
    // The name of the area comes some frames after the world.
    pass(200);
    expect(said).toEqual([]);
    world.area = true;
    pass(4000);
    expect(said).toEqual([]);
    world.area = false;
    // It fades.
    pass(200);
    expect(said).toEqual([]);
    pass(200);
    expect(said).toEqual(['ui.skillbar.arrived']);
  });

  it('comes at once in the middle of the game', () => {
    const { fresh, world, said, pass } = setup();
    world.ready = true;
    pass(3000);
    fresh.arrived([{ skillId: 'skill.second_wind', place: 10 }]);
    expect(said).toEqual(['ui.skillbar.arrived']);
  });
});
