import { describe, expect, it } from 'vitest';
import { AutoLootSender } from './auto-loot';

describe('AutoLootSender (M4.10 set_auto_loot)', () => {
  it('sends after self (force) even unchanged, and only changes otherwise', () => {
    const sender = new AutoLootSender();
    expect(sender.update(true, 0, true)).toBe(true);
    sender.markSent(true);
    expect(sender.update(true, 5000)).toBeNull();
    expect(sender.update(false, 5000)).toBe(false);
    sender.markSent(false);
    expect(sender.update(false, 9000, true)).toBe(false);
  });

  it('keeps below 2/s: a quick change waits, only the newest value goes out', () => {
    const sender = new AutoLootSender();
    expect(sender.update(true, 0, true)).toBe(true);
    sender.markSent(true);
    expect(sender.update(false, 100)).toBeNull();
    expect(sender.nextDueInMs(100)).toBeGreaterThan(0);
    expect(sender.due(200)).toBeNull();
    expect(sender.due(700)).toBe(false);
    sender.markSent(false);
    expect(sender.nextDueInMs(700)).toBeNull();
  });

  it('a value changed back before its send is dropped; reset forgets the server state', () => {
    const sender = new AutoLootSender();
    sender.update(true, 0, true);
    sender.markSent(true);
    expect(sender.update(false, 100)).toBeNull();
    expect(sender.update(true, 200)).toBeNull();
    expect(sender.due(2000)).toBeNull();
    sender.reset();
    expect(sender.update(true, 3000)).toBe(true);
  });
});
