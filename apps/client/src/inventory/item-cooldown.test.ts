import { describe, expect, it } from 'vitest';
import { ItemCooldown } from './item-cooldown';

describe('ItemCooldown (M4.10 item slots)', () => {
  it('a committed use starts the full shared cooldown, other deltas do not', () => {
    const cooldown = new ItemCooldown(10);
    cooldown.onDelta({ reason: 'loot' }, 0);
    expect(cooldown.at(0)).toBeNull();
    cooldown.onDelta({ reason: 'use' }, 1000);
    expect(cooldown.at(1000)).toEqual({ remainingMs: 10_000, totalMs: 10_000 });
    expect(cooldown.at(6000)).toEqual({ remainingMs: 5000, totalMs: 10_000 });
    expect(cooldown.at(11_000)).toBeNull();
  });

  it('a cooldown refusal corrects the remaining time to the server seconds', () => {
    const cooldown = new ItemCooldown(10);
    cooldown.onRejected({ action: 'use', reason: 'cooldown', params: { seconds: 4 } }, 500);
    expect(cooldown.at(500)).toEqual({ remainingMs: 4000, totalMs: 10_000 });
    // Other refusals and actions leave it alone.
    cooldown.onRejected({ action: 'use', reason: 'not_needed' }, 600);
    cooldown.onRejected({ action: 'equip', reason: 'cooldown', params: { seconds: 9 } }, 600);
    cooldown.onRejected({ action: 'use', reason: 'cooldown', params: { seconds: 'x' } }, 600);
    expect(cooldown.at(600)?.remainingMs).toBe(3900);
  });

  it('reset (self) forgets it; a zero cooldown never starts', () => {
    const cooldown = new ItemCooldown(10);
    cooldown.onDelta({ reason: 'use' }, 0);
    cooldown.reset();
    expect(cooldown.at(1)).toBeNull();
    const none = new ItemCooldown(0);
    none.onDelta({ reason: 'use' }, 0);
    expect(none.at(0)).toBeNull();
  });
});
