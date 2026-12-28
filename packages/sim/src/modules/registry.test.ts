import { describe, expect, it } from 'vitest';
import { createModuleRegistry } from '../core';
import { createTestSimulation, runTicks } from '../testing';
import { templateModule } from './_template';
import { GAME_MODULES } from './registry';

describe('GAME_MODULES', () => {
  it('resolves without errors and does not include the template', () => {
    const resolved = createModuleRegistry(GAME_MODULES).resolve();
    expect(resolved).toHaveLength(GAME_MODULES.length);
    expect(GAME_MODULES).not.toContain(templateModule);
  });

  it('resolves spatial before presence whatever the list order', () => {
    const ids = (modules: typeof GAME_MODULES) =>
      createModuleRegistry(modules)
        .resolve()
        .map((m) => m.id);
    // D2 (ADR 0100): companions needs quests (right after answers by id) and party, nobody needs companions.
    for (const order of [GAME_MODULES, [...GAME_MODULES].reverse()]) {
      const resolved = ids(order);
      expect(resolved).toContain('spatial');
      expect(resolved).toContain('presence');
      expect(resolved.indexOf('spatial')).toBeLessThan(resolved.indexOf('presence'));
    }
  });

  it('resolves the M4 module order whatever the list order', () => {
    // Kahn's algorithm with ties by id: movement and presence both only need spatial, so the
    // smaller id (movement) goes first; aoi needs presence; vitals needs presence, combat needs
    // vitals, spawn needs vitals (tie with combat broken by id), ai needs combat and spawn;
    // progression (M4) needs presence, vitals and spawn (tie with ai broken by id); locomotion
    // (M4.5) needs movement, presence, vitals and combat (tie with spawn broken by id); gm (M4.7)
    // needs spatial, movement, presence and (M4.15) vitals; rest (M4.8) needs
    // movement, presence, vitals and combat. Inventory (M5) needs presence, vitals and
    // progression; loot (M5) needs spawn, combat and inventory.
    // M7 (ADR 0031): effects needs spatial, movement and vitals (right after combat by id);
    // skills needs combat, effects, spawn and progression (after inventory and loot by id);
    // ai, locomotion and rest need skills (M7.md §6.3), so they come last (ties by id).
    // M5.1 (ADR 0033): events needs ai, progression and inventory (right after ai by id).
    // M6.2 (ADR 0040): discovery needs spatial, presence, vitals and progression (right after
    // progression by id); travel needs rest, skills and discovery, so it comes after them.
    // M6 (ADR 0049, ADR 0050): npc needs travel, shop needs npc and inventory: both last.
    // M6.1 (ADR 0051): quests needs npc (right before shop by id).
    // M6.5 (ADR 0083): chest needs npc and inventory (right after npc by id).
    // V3 (ADR 0097): buckles needs npc and inventory (before chest by id).
    // D1 (ADR 0099): party needs only spatial, presence and vitals (right before spawn by id).
    // R2.1 (ADR 0088): marks needs hazards (right after it by id), skills needs marks.
    // R2.4 (ADR 0090): encounters needs travel (right after it by id), quests needs encounters.
    // R3 (ADR 0093): branches needs only presence (right after aoi by id), skills needs branches.
    // P3: lamps needs spawn (right after it by id), ai and quests ask it.
    // P1 (ADR 0095): tide needs npc (the world time), nobody needs tide: last by id.
    // R3 (ADR 0093): branches needs only presence (right after aoi by id), skills needs branches; answers needs quests (right before shop by id).
    for (const order of [GAME_MODULES, [...GAME_MODULES].reverse()]) {
      const resolved = createModuleRegistry(order)
        .resolve()
        .map((m) => m.id);
      expect(resolved).toEqual([
        'spatial',
        'movement',
        'presence',
        'aoi',
        'branches',
        'vitals',
        'combat',
        'effects',
        'gm',
        'hazards',
        'marks',
        'party',
        'spawn',
        'lamps',
        'progression',
        'discovery',
        'inventory',
        'loot',
        'skills',
        'ai',
        'events',
        'locomotion',
        'rest',
        'travel',
        'encounters',
        'npc',
        'buckles',
        'chest',
        'quests',
        'answers',
        'companions',
        'shop',
        'tide',
      ]);
    }
  });

  it('registers the systems of the M3 phase table (M3.md §5.0)', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES });
    const systems = sim.modules.flatMap((m) =>
      (m.systems ?? []).map((s) => [s.id, s.phase, s.order ?? 0]),
    );
    const phases = ['commands', 'pre_update', 'update', 'post_update'];
    const byPhaseAndOrder = [...systems].sort(
      (a, b) =>
        phases.indexOf(a[1] as string) - phases.indexOf(b[1] as string) ||
        (a[2] as number) - (b[2] as number),
    );
    expect(byPhaseAndOrder).toEqual([
      ['spawn.respawn', 'pre_update', 0],
      // D1 (ADR 0099): who is in a bond or in step is settled before anybody fights.
      ['party.watch', 'pre_update', 5],
      // P3: a lamp that burned out quiets nobody in this tick.
      ['lamps.burn', 'pre_update', 9],
      ['ai.think', 'pre_update', 10],
      // R2.4 (ADR 0090): the creatures of private fights, which have no brain.
      ['encounters.lead', 'pre_update', 12],
      // D2: he sees the fights of this tick and walks in the same one.
      ['companions.lead', 'pre_update', 14],
      ['events.run', 'pre_update', 15],
      // P1 (ADR 0095): the water changes the reasons of running before they are applied.
      ['tide.water', 'pre_update', 19],
      ['locomotion.unlock', 'pre_update', 20],
      ['movement.advance', 'update', 0],
      ['movement.steer', 'update', 1],
      ['movement.route', 'update', 2],
      ['combat.update', 'update', 10],
      // M4.16 (ADR 0031 addendum): the walk into the range of a skill.
      ['skills.approach', 'update', 12],
      ['skills.cast', 'update', 15],
      // R2.1 (ADR 0088): who cannot act is remembered while a mark fills, burned-out patches go before the burn.
      ['marks.watch', 'update', 16],
      ['marks.patches', 'update', 16],
      // R2.1: a trap looks where everybody stands after the casts of the tick.
      ['skills.traps', 'update', 16],
      ['skills.step_aside', 'update', 17],
      // M4.10 review fix: a player intent deferred behind an automatic claim runs first.
      ['inventory.resume_deferred', 'update', 19],
      ['effects.update', 'update', 20],
      ['loot.approach', 'update', 20],
      ['quests.process', 'update', 20.5],
      // M4.10 (ADR 0035): automatic pickup right after a manual approach arrived.
      ['loot.auto_pickup', 'update', 21],
      // M6 (ADR 0049): talking on arrival, then the leash of a conversation.
      ['npc.approach', 'update', 22],
      ['npc.leash', 'update', 23],
      // M6.5 (ADR 0085): a talk opened in this tick stops a walker in this tick.
      ['npc.walk', 'update', 24],
      // M4.18 (ADR 0070): the ground burns after the fights, before the channels it interrupts.
      ['hazards.burn', 'update', 30],
      ['hazards.crusts', 'update', 31],
      ['travel.channel', 'update', 50],
      ['quests.use', 'update', 51],
      // R2.1: shields that are over.
      ['vitals.shield', 'post_update', -11],
      ['vitals.regen', 'post_update', -10],
      ['aoi.update', 'post_update', 0],
      ['loot.expire', 'post_update', 5],
      ['discovery.scan', 'post_update', 20],
      ['quests.scan', 'post_update', 21],
      ['shop.sweep', 'post_update', 30],
    ]);
  });

  it('runs headless with the test content', () => {
    const sim = createTestSimulation({ modules: GAME_MODULES });
    expect(() => runTicks(sim, 100)).not.toThrow();
  });
});
