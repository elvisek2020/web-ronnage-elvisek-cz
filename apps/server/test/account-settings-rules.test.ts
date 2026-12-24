import { describe, expect, it } from 'vitest';
import {
  changedAtOf,
  isStorableSection,
  winnerOf,
  type AccountSettingInput,
} from '../src/account-settings';

const at = (ms: number) => new Date(ms);
const input = (patch: Partial<AccountSettingInput> = {}): AccountSettingInput => ({
  section: 'controls',
  characterId: null,
  format: 1,
  data: { from: 'input' },
  changedAt: at(2000),
  ...patch,
});
const stored = (patch: Partial<AccountSettingInput> = {}) => ({
  ...input({ data: { from: 'stored' }, changedAt: at(1000) }),
  ...patch,
});

describe('winnerOf (ADR 0056)', () => {
  it('the newest change of a section wins, the same moment keeps what is stored', () => {
    expect(winnerOf(undefined, input())).toEqual(input());
    expect(winnerOf(stored(), input()).data).toEqual({ from: 'input' });
    expect(winnerOf(stored({ changedAt: at(3000) }), input()).data).toEqual({ from: 'stored' });
    expect(winnerOf(stored({ changedAt: at(2000) }), input()).data).toEqual({ from: 'stored' });
  });

  it('an older client never damages the record of a newer one', () => {
    const newer = stored({ format: 2 });
    expect(winnerOf(newer, input({ changedAt: at(9000) }))).toBe(newer);
    expect(winnerOf(stored({ changedAt: at(9000) }), input({ format: 2 })).format).toBe(2);
  });

  it('fog is merged, never lost, whichever device comes first', () => {
    const fog = (b: string, ms: number) =>
      input({ section: 'fog', data: { zones: { z: { c: 8, r: 2, b } } }, changedAt: at(ms) });
    // Bytes 01 00, 00 80 → 01 80.
    const merged = winnerOf(fog('AQA=', 5000), fog('AIA=', 1000));
    expect(merged.data).toEqual({ zones: { z: { c: 8, r: 2, b: 'AYA=' } } });
    expect(merged.changedAt).toEqual(at(5000));
  });

  it('a merged fog over the limit of its section is not computed, junk does not block it', () => {
    const fog = (zones: Record<string, unknown>, ms = 5000) =>
      input({ section: 'fog', data: { zones }, changedAt: at(ms) });
    const row = { c: 1024, r: 1, b: Buffer.alloc(128, 1).toString('base64') };
    const column = { c: 1, r: 1024, b: Buffer.alloc(128, 1).toString('base64') };
    const before = fog({ z: row }, 1000);
    expect(winnerOf(before, fog({ z: column }))).toBe(before);
    const junk = fog({ z: { c: 1024, r: 1024, b: '' }, y: { c: 1e9, r: 1e9, b: 'AA==' } }, 1000);
    expect(winnerOf(junk, fog({ z: row })).data).toEqual({ zones: { z: row } });
    // Two zones of 1024 x 1536 m fit.
    const zone = { c: 128, r: 192, b: Buffer.alloc(3072, 7).toString('base64') };
    const merged = winnerOf(fog({ a: zone, b: zone }, 1), fog({ b: zone }));
    expect(Object.keys(merged.data.zones as object)).toEqual(['a', 'b']);
    expect(isStorableSection({ section: 'fog', data: merged.data })).toBe(true);
  });

  it('takes the volumes and the display of a client, nothing far larger', () => {
    const channels = ['master', 'music', 'sfx', 'ui', 'ambient'];
    const data = Object.fromEntries(channels.map((id) => [id, { volume: 100, muted: false }]));
    expect(isStorableSection({ section: 'audio', data })).toBe(true);
    const display = { uiScale: 1.35, monitor: false };
    expect(isStorableSection({ section: 'display', data: display })).toBe(true);
    for (const section of ['audio', 'display'] as const) {
      expect(isStorableSection({ section, data: { x: 'x'.repeat(512) } }), section).toBe(false);
    }
  });

  it('the age of a change becomes server time', () => {
    expect(changedAtOf({ ageMs: 1500 }, 10_000)).toEqual(at(8500));
  });
});
