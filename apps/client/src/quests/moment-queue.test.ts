import { describe, expect, it } from 'vitest';
import { MOMENT_MS, MomentQueue, type Moment } from './moment-queue';

function setup() {
  let now = 0;
  let timer: { run: () => void; at: number } | null = null;
  const log: string[] = [];
  const name = (moment: Moment) =>
    moment.kind === 'area'
      ? moment.title
      : moment.kind === 'quest'
        ? `${moment.questId}+${moment.more}`
        : moment.kind === 'discovery'
          ? `!${moment.name}`
          : moment.chapterId;
  const queue = new MomentQueue({
    show: (moment) => log.push(name(moment)),
    hide: (moment) => log.push(`-${name(moment)}`),
    now: () => now,
    setTimer: (run, ms) => (timer = { run, at: now + ms }),
    clearTimer: () => (timer = null),
  });
  const pass = (ms: number) => {
    now += ms;
    while (timer && timer.at <= now) {
      const { run } = timer;
      timer = null;
      run();
    }
  };
  const quest = (questId: string) => queue.push({ kind: 'quest', questId, more: 0 });
  const area = (title: string) => queue.push({ kind: 'area', title, subtitle: null });
  return { queue, log, pass, quest, area };
}

describe('MomentQueue (M6.1)', () => {
  it('shows one thing at a time, a finished quest never replaces another', () => {
    const { queue, log, pass, quest } = setup();
    quest('a');
    quest('b');
    queue.push({ kind: 'chapter', chapterId: 'one' });
    expect(log).toEqual(['a+0']);
    pass(MOMENT_MS.quest);
    pass(MOMENT_MS.quest);
    pass(MOMENT_MS.chapter);
    expect(log).toEqual(['a+0', '-a+0', 'b+0', '-b+0', 'one', '-one']);
    expect(queue.visible).toBeNull();
  });

  it('puts a finished quest in the place of an area, a new area after it', () => {
    const { log, pass, quest, area } = setup();
    area('Kotlina');
    quest('a');
    area('Brod');
    area('Rokle');
    expect(log).toEqual(['Kotlina', '-Kotlina', 'a+0']);
    pass(MOMENT_MS.quest);
    expect(log.slice(-2)).toEqual(['-a+0', 'Rokle']);
  });

  it('tells a discovered place once, whichever message comes first', () => {
    const first = setup();
    first.area('Ostrůvek');
    first.queue.push({ kind: 'discovery', name: 'Ostrůvek' });
    first.pass(60_000);
    expect(first.log).toEqual(['Ostrůvek', '-Ostrůvek', '!Ostrůvek', '-!Ostrůvek']);
    const later = setup();
    later.quest('a');
    later.queue.push({ kind: 'discovery', name: 'Ostrůvek' });
    later.area('Ostrůvek');
    later.pass(MOMENT_MS.quest);
    later.pass(MOMENT_MS.discovery);
    expect(later.log).toEqual(['a+0', '-a+0', '!Ostrůvek', '-!Ostrůvek']);
    later.pass(20_000);
    later.area('Ostrůvek');
    expect(later.log.at(-1)).toBe('Ostrůvek');
  });

  it('forgets an area that is old news', () => {
    const { log, pass, quest, area } = setup();
    quest('a');
    quest('b');
    area('Brod');
    pass(MOMENT_MS.quest);
    pass(MOMENT_MS.quest);
    expect(log).toEqual(['a+0', '-a+0', 'b+0', '-b+0']);
  });

  it('joins more than three waiting quests, chapters keep their own moment', () => {
    const { queue, log, pass, quest } = setup();
    for (const id of ['a', 'b', 'c']) quest(id);
    queue.push({ kind: 'chapter', chapterId: 'one' });
    for (const id of ['d', 'e', 'f']) quest(id);
    for (let i = 0; i < 6; i += 1) pass(MOMENT_MS.chapter);
    expect(log.filter((line) => !line.startsWith('-'))).toEqual(['a+0', 'b+3', 'one', 'f+0']);
  });

  it('is empty after leaving the world', () => {
    const { queue, log, pass, quest } = setup();
    quest('a');
    quest('b');
    queue.clear();
    pass(60_000);
    expect(log).toEqual(['a+0', '-a+0']);
  });

  it('the last page of the story waits for the wreath of its quest and stays long enough to be read (R2.4)', () => {
    const { queue, log, pass, quest } = setup();
    quest('last');
    queue.push({ kind: 'finale', questId: 'last', chapterId: 'fire' });
    pass(MOMENT_MS.quest);
    expect(log).toEqual(['last+0', '-last+0', 'fire']);
    pass(MOMENT_MS.chapter);
    expect(log).toHaveLength(3);
    pass(MOMENT_MS.finale);
    expect(log.at(-1)).toBe('-fire');
  });
});
