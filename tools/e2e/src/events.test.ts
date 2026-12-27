import { readFileSync } from 'node:fs';
import type { EventStateMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EVENTS_CMD,
  DEFAULT_INVENTORY_CMD,
  E2E_EVENTS_CMD_ENV,
  E2E_INVENTORY_CMD_ENV,
  EVENTS_CONTENT,
  cliSaidOk,
  describeStates,
  eventRewardCurrencyRows,
  eventsCommand,
  freshEventsPlayers,
  invasionActive,
  invasionPhase,
  inventoryCommand,
  latestState,
  RAID_CONTENT,
  raidRewardOf,
  rewardProblems,
} from './events';

/** M5.1 (docs/milestones/M5.1.md §11): pure helpers of the E2E scenario `events`. */
function drill(
  phase: EventStateMessage['phase'],
  extra: Partial<EventStateMessage> = {},
): EventStateMessage {
  return {
    id: EVENTS_CONTENT.drill,
    kind: 'invasion',
    nameKey: EVENTS_CONTENT.drillNameKey,
    phase,
    ...extra,
  };
}
function boost(phase: EventStateMessage['phase'], xpFactor?: number): EventStateMessage {
  return {
    id: 'xp_boost',
    kind: 'xp_boost',
    nameKey: 'event.xp_boost.name',
    phase,
    ...(xpFactor ? { xpFactor } : {}),
  };
}

describe('raid (M4.16)', () => {
  it('the constants are those of content/events.yaml', () => {
    const yaml = readFileSync(new URL('../../../content/events.yaml', import.meta.url), 'utf8');
    const raid = yaml.slice(yaml.indexOf(RAID_CONTENT.id), yaml.indexOf(EVENTS_CONTENT.drill));
    const number = (key: string) => Number(new RegExp(`${key}: ([0-9.]+)`).exec(raid)?.[1]);
    expect(number('xp_share')).toBe(RAID_CONTENT.xpShare);
    expect(number('min_xp')).toBe(RAID_CONTENT.minXp);
    expect(/gold:\s*\[([^\]]+)\]/.exec(raid)?.[1]?.match(/\d+/g)?.map(Number)).toEqual(
      RAID_CONTENT.gold,
    );
  });

  it('raidRewardOf: a share of the level, never under the minimum, no XP at the cap', () => {
    expect(raidRewardOf(1, 100)).toEqual({ xp: 30, currency: 10 });
    expect(raidRewardOf(10, 25_119)).toEqual({ xp: 1005, currency: 95 });
    expect(raidRewardOf(20, 0)).toEqual({ xp: 0, currency: 440 });
  });
});

describe('CLI commands from env', () => {
  it('default to the server package scripts and split overrides', () => {
    expect(eventsCommand({})).toEqual(DEFAULT_EVENTS_CMD.split(' '));
    expect(inventoryCommand({})).toEqual(DEFAULT_INVENTORY_CMD.split(' '));
    expect(
      eventsCommand({ [E2E_EVENTS_CMD_ENV]: 'docker compose exec -T server node dist/events.js' }),
    ).toEqual(['docker', 'compose', 'exec', '-T', 'server', 'node', 'dist/events.js']);
    expect(inventoryCommand({ [E2E_INVENTORY_CMD_ENV]: '  ' })).toEqual(
      DEFAULT_INVENTORY_CMD.split(' '),
    );
  });
});

describe('fresh identities', () => {
  it('are .test addresses with letters-only names, A warden and B rune mage', () => {
    const { a, b } = freshEventsPlayers(() => 0);
    expect(a).toMatchObject({
      label: 'A',
      classId: 'class.warden',
      characterName: 'Hlidkaaaaaaaaa',
    });
    expect(b).toMatchObject({ label: 'B', classId: 'class.rune_mage' });
    expect(a.email).toMatch(/^e2e-events-a-[0-9a-f]{12}@ronnage\.test$/);
    expect(b.characterName).toMatch(/^Obrance[a-z]{8}$/);
  });
});

describe('event states', () => {
  const states = [
    boost('running', 2),
    drill('announced'),
    drill('running', { wave: 1, waves: 1 }),
    boost('ended'),
  ];

  it('latestState and invasionPhase find the right message', () => {
    expect(latestState(states, 'xp_boost')?.phase).toBe('ended');
    expect(latestState(states, 'invasion')?.phase).toBe('running');
    expect(latestState([], 'invasion')).toBeUndefined();
    expect(invasionPhase(states, 'running', EVENTS_CONTENT.drill)?.wave).toBe(1);
    expect(invasionPhase(states, 'announced', EVENTS_CONTENT.drill, 2)).toBeUndefined();
    expect(invasionPhase(states, 'announced', 'event.other')).toBeUndefined();
  });

  it('invasionActive follows the latest invasion state', () => {
    expect(invasionActive(states)).toBe(true);
    expect(invasionActive([...states, drill('success', { outcome: 'success' })])).toBe(true);
    expect(invasionActive([...states, drill('ended', { outcome: 'stopped' })])).toBe(false);
    expect(invasionActive([boost('running', 2)])).toBe(false);
  });

  it('describeStates is compact', () => {
    expect(describeStates([])).toBe('no event_state');
    expect(describeStates(states)).toBe(
      'xp_boost running x2, event.gate_drill announced, event.gate_drill running 1/1, xp_boost ended',
    );
  });
});

describe('rewardProblems', () => {
  const expected = {
    id: EVENTS_CONTENT.drill,
    nameKey: EVENTS_CONTENT.drillNameKey,
    ...EVENTS_CONTENT.reward,
  };

  it('accepts the drill reward and lists every difference', () => {
    expect(rewardProblems({ ...expected, items: [] }, expected)).toEqual([]);
    expect(
      rewardProblems(
        { ...expected, xp: 100, currency: 0, items: [{ itemId: 'item.x', qty: 1 }] },
        expected,
      ),
    ).toEqual([
      'xp 100, expected 50',
      'currency 0, expected 20',
      'items [{"itemId":"item.x","qty":1}], expected none',
    ]);
  });
});

describe('CLI output', () => {
  it('eventRewardCurrencyRows keeps event_reward rows with a currency delta', () => {
    const stdout = [
      '> @ronnage/server inventory', // pnpm header
      JSON.stringify([
        { reason: 'event_reward', currencyDelta: 20, itemId: null },
        { reason: 'loot', currencyDelta: 7 },
        { reason: 'event_reward', currencyDelta: 0, itemId: 'item.x' },
      ]),
    ].join('\n');
    expect(eventRewardCurrencyRows(stdout)).toEqual([{ currencyDelta: 20 }]);
    expect(() => eventRewardCurrencyRows('{"a":1}')).toThrow('expected an array');
  });

  it('cliSaidOk finds the ok line', () => {
    expect(cliSaidOk('> header\nok: event.gate_drill announced\n')).toBe(true);
    expect(cliSaidOk('queued 3 (not waiting for the server)\n')).toBe(false);
  });
});
