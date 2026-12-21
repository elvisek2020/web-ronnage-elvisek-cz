import type { MetaResponse } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { BotApi, type BotFetch } from './api';
import { randomAppearance } from './appearance';
import { seededRandom } from './nav';

const catalog: MetaResponse['appearance'] = {
  slots: [
    {
      id: 'body',
      kind: 'body',
      nameKey: 'b',
      options: [
        { id: 'sturdy', nameKey: 'b.s' },
        { id: 'slender', nameKey: 'b.l' },
      ],
    },
    {
      id: 'hair',
      kind: 'part',
      nameKey: 'h',
      options: [
        { id: 'none', nameKey: 'h.n' },
        { id: 'crest', nameKey: 'h.c', classes: ['class.warden'] },
      ],
    },
    {
      id: 'cape',
      kind: 'tint',
      nameKey: 'c',
      options: [{ id: 'red', nameKey: 'c.r', color: '#ff0000', classes: ['class.warden'] }],
    },
  ],
};

describe('randomAppearance (M4.3)', () => {
  it('picks one offered option per slot, respecting class limits', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const mage = randomAppearance(catalog, 'class.rune_mage', seededRandom(seed));
      expect(['sturdy', 'slender']).toContain(mage.body);
      expect(mage.hair).toBe('none');
      expect('cape' in mage).toBe(false);
      const warden = randomAppearance(catalog, 'class.warden', seededRandom(seed));
      expect(['none', 'crest']).toContain(warden.hair);
      expect(warden.cape).toBe('red');
    }
  });

  it('is reproducible per seed and covers the options', () => {
    expect(randomAppearance(catalog, 'class.warden', seededRandom(7))).toEqual(
      randomAppearance(catalog, 'class.warden', seededRandom(7)),
    );
    const bodies = new Set(
      Array.from(
        { length: 50 },
        (_, seed) => randomAppearance(catalog, 'class.warden', seededRandom(seed + 1)).body,
      ),
    );
    expect(bodies).toEqual(new Set(['sturdy', 'slender']));
    expect(randomAppearance({ slots: [] }, 'class.warden', () => 0.5)).toEqual({});
    // random() never reaches 1, but a misbehaving source must not index past the end.
    expect(randomAppearance(catalog, 'class.warden', () => 1).body).toBe('slender');
  });
});

describe('BotApi.character with an appearance', () => {
  it('sends the appearance only when creating a character', async () => {
    const bodies: unknown[] = [];
    const summary = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Brodyslav',
      classId: 'class.warden',
      level: 1,
      zoneId: 'zone.greenhollow',
      appearance: { body: 'sturdy' },
    };
    const fetchImpl: BotFetch = (_url, init) => {
      if (init?.method === 'GET') {
        return Promise.resolve(Response.json({ characters: [], maxCharacters: 1 }));
      }
      bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : 'null'));
      return Promise.resolve(Response.json({ character: summary }, { status: 201 }));
    };
    const api = new BotApi('http://bots.test', fetchImpl);
    const created = await api.character('token', 'Brodyslav', 'class.warden', { body: 'sturdy' });
    expect(created.appearance).toEqual({ body: 'sturdy' });
    await api.character('token', 'Brodyslav', 'class.warden');
    expect(bodies).toEqual([
      { name: 'Brodyslav', classId: 'class.warden', appearance: { body: 'sturdy' } },
      { name: 'Brodyslav', classId: 'class.warden' },
    ]);
  });
});
