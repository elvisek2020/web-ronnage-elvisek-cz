import { describe, expect, it } from 'vitest';
import type { SimContext } from './context';
import { createScheduler, type Phase, type SystemDef } from './scheduler';

const system = (id: string, phase: Phase, order?: number, log?: string[]): SystemDef => ({
  id,
  phase,
  order,
  run: () => log?.push(id),
});

describe('Scheduler', () => {
  it('orders by phase, then order, then module index, then id', () => {
    const scheduler = createScheduler();
    scheduler.add(system('b.cleanup', 'cleanup'), 0);
    scheduler.add(system('b.late', 'update', 5), 0);
    scheduler.add(system('b.second_module', 'update'), 1);
    scheduler.add(system('a.zeta', 'update'), 0);
    scheduler.add(system('a.alpha', 'update'), 0);
    scheduler.add(system('a.early', 'update', -1), 1);
    scheduler.add(system('c.input', 'input'), 2);
    scheduler.add(system('c.pre', 'pre_update'), 2);
    scheduler.add(system('c.post', 'post_update'), 2);
    expect(scheduler.systems().map((s) => s.id)).toEqual([
      'c.input',
      'c.pre',
      'a.early',
      'a.alpha',
      'a.zeta',
      'b.second_module',
      'b.late',
      'c.post',
      'b.cleanup',
    ]);
  });

  it('runTick runs systems in that order', () => {
    const log: string[] = [];
    const scheduler = createScheduler();
    scheduler.add(system('m.two', 'update', 0, log), 0);
    scheduler.add(system('m.one', 'input', 0, log), 0);
    scheduler.runTick({} as SimContext);
    scheduler.add(system('m.three', 'cleanup', 0, log), 0);
    scheduler.runTick({} as SimContext);
    expect(log).toEqual(['m.one', 'm.two', 'm.one', 'm.two', 'm.three']);
  });

  it('rejects duplicate ids, unknown phases and non-finite order', () => {
    const scheduler = createScheduler();
    scheduler.add(system('m.a', 'update'), 0);
    expect(() => scheduler.add(system('m.a', 'cleanup'), 1)).toThrow(/already scheduled/);
    expect(() => scheduler.add(system('m.b', 'later' as Phase), 0)).toThrow(/unknown phase/);
    expect(() => scheduler.add(system('m.c', 'update', Number.NaN), 0)).toThrow(/order/);
  });
});
