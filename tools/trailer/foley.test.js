import { describe, expect, it } from 'vitest';
import { namesOf } from './foley.mjs';

const SKILLS = {
  'skill.ground_stomp': { lay: 'mark_warn', land: 'stones_land' },
  'skill.sweep': { hit: 'sweep' },
};
const of = (type, event) => namesOf({ type, event, own: 1 }, SKILLS);

describe('the sounds of a filmed fight', () => {
  it('are those of the game', () => {
    expect(of('combat.attack_resolved', { crit: true })).toEqual(['crit']);
    expect(of('combat.attack_resolved', { killed: true })).toEqual(['hit', 'death']);
    expect(of('combat.attack_resolved', { miss: true })).toEqual(['miss']);
    expect(of('skills.hit', { skillId: 'skill.sweep' })).toEqual(['sweep']);
  });

  it('warn of a blow, land it, and break it', () => {
    const cast = { entity: 2, skillId: 'skill.ground_stomp' };
    expect(of('skills.cast_started', cast)).toEqual(['mark_warn']);
    expect(of('skills.cast_ended', { ...cast, result: 'completed' })).toEqual(['stones_land']);
    expect(of('skills.cast_ended', { ...cast, result: 'interrupted' })).toEqual(['cast_broken']);
  });
});
