import { describe, expect, it } from 'vitest';
import { QuestUseCast } from './use-cast';

const START = { objectId: 'shard', castMs: 2000, remainingMs: 2000 };
const end = (reason: 'done' | 'moved') => ({ objectId: null, castMs: 0, remainingMs: 0, reason });

describe('channel at a quest object (M6.1)', () => {
  it('fills the cast bar with the words of the object', () => {
    const cast = new QuestUseCast();
    cast.apply(START, 'Natrhej mateřídoušku', 100);
    expect(cast.viewAt(1100)).toMatchObject({
      label: 'Natrhej mateřídoušku',
      fraction: 0.5,
      remainingMs: 1000,
      interrupted: false,
    });
    cast.apply(end('done'), '', 2100);
    expect(cast.viewAt(2100)).toBeNull();
  });

  it('says for a moment that it was interrupted, and never hangs', () => {
    const cast = new QuestUseCast();
    cast.apply(START, 'x', 0);
    cast.apply(end('moved'), '', 500);
    expect(cast.viewAt(600)?.interrupted).toBe(true);
    expect(cast.viewAt(2000)).toBeNull();
    cast.apply(START, 'x', 3000);
    expect(cast.viewAt(9000)).toBeNull();
    cast.reset();
    expect(cast.viewAt(3100)).toBeNull();
  });

  it('P1: an object without a quest has a name of its own, and everybody may ask what is worked at', () => {
    const cast = new QuestUseCast();
    cast.name('tide_find', () => 'Vykopat');
    expect(cast.objectAt(0)).toBeNull();
    cast.apply({ ...START, objectId: 'tide_find' }, '', 0);
    expect([cast.viewAt(500)?.label, cast.objectAt(500)]).toEqual(['Vykopat', 'tide_find']);
    // The answer got lost.
    expect(cast.objectAt(4000)).toBeNull();
    cast.apply(START, 'Střep', 0);
    expect([cast.viewAt(500)?.label, cast.objectAt(500)]).toEqual(['Střep', 'shard']);
    cast.apply(end('done'), '', 2000);
    expect(cast.objectAt(2000)).toBeNull();
  });
});
