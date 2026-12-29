import { describe, expect, it } from 'vitest';
import type { WindowPart } from './parts';
import { CHAT_ROOM_PX, HostWindows, type WindowStage } from './windows';

const RECT = { left: 700, top: 140 } as DOMRect;

/** Windows that say themselves when they close, like the real ones of features. */
function setup(...given: (Partial<WindowPart> & { id: string; quiet?: true })[]) {
  const log: string[] = [];
  const open = new Set<string>();
  const stage: WindowStage = {
    dim: (on) => log.push(`dim ${on}`),
    hidePlates: (hidden) => log.push(`plates hidden ${hidden}`),
    coverChat: (covered) => log.push(`chat covered ${covered}`),
    changed: () => log.push('changed'),
    beside: (rect) => ({ x: rect ? 100 : 0, y: 0 }),
    arrange: (shift, lit, left) =>
      log.push(`picture ${shift.x},${shift.y} lit ${lit ? `${lit.x},${lit.y}` : '-'} left ${left}`),
  };
  const windows: HostWindows = new HostWindows(
    given.map(({ quiet, ...part }) => ({
      group: 'large',
      isOpen: () => open.has(part.id),
      close() {
        open.delete(part.id);
        log.push(`${part.id} closes`);
        if (!quiet) windows.closed(part.id);
      },
      ...part,
    })),
    stage,
  );
  const show = (id: string) => {
    open.add(id);
    windows.opened(id);
  };
  return { windows, open, show, take: () => log.splice(0) };
}

describe('windows of the world HUD (M4.20)', () => {
  it('says whether a large one is open, not which', () => {
    const { windows, show, open } = setup({ id: 'a' }, { id: 'small', group: 'none' });
    show('small');
    expect(windows.largeOpen).toBe(false);
    show('a');
    expect(windows.largeOpen).toBe(true);
    // Only a report of the player asks which.
    expect(windows.openIds()).toEqual(['a', 'small']);
    open.delete('a');
    expect(windows.largeOpen).toBe(false);
  });

  it('the one that opens closes the others of its group first, then dresses the room', () => {
    const { show, open, take } = setup({ id: 'a', dims: true }, { id: 'b', hidesPlates: true });
    show('a');
    expect(take()).toEqual(['dim true', 'changed']);
    show('b');
    expect([...open]).toEqual(['b']);
    expect(take()).toEqual(['a closes', 'dim false', 'changed', 'plates hidden true', 'changed']);
  });

  it('nothing closes twice, and a window outside the group neither closes others nor is closed', () => {
    const { windows, show, open, take } = setup({ id: 'a' }, { id: 'map', group: 'none' });
    show('a');
    show('map');
    windows.makeWay('a');
    windows.opened('a');
    expect([...open]).toEqual(['a', 'map']);
    expect(take().filter((line) => line.endsWith('closes'))).toEqual([]);
    expect([windows.isOpen('a'), windows.isOpen('map')]).toEqual([true, true]);
    // The map alone is nothing to read beside the world.
    expect(windows.largeOpen).toBe(true);
    open.delete('a');
    expect(windows.largeOpen).toBe(false);
  });

  it('making way changes nothing around by itself', () => {
    const { windows, show, take } = setup({ id: 'a', quiet: true, dims: true }, { id: 'b' });
    show('a');
    take();
    windows.makeWay('b');
    expect(take()).toEqual(['a closes']);
  });

  it('touches only what the window asked for', () => {
    const { windows, show, take } = setup({ id: 'plain' });
    show('plain');
    windows.closed('plain');
    expect(take()).toEqual(['changed', 'changed']);
  });

  it('covers the chat always, or only where the window lies over it', () => {
    let left: number | null = CHAT_ROOM_PX;
    const { windows, show, open, take } = setup(
      { id: 'talk', coversChat: 'always' },
      { id: 'list', coversChat: 'when_narrow', left: () => left },
    );
    const chat = () => take().filter((line) => line.startsWith('chat'));
    show('talk');
    expect(chat()).toEqual(['chat covered true']);
    open.delete('talk');
    windows.closed('talk');
    expect(chat()).toEqual(['chat covered false']);
    windows.opened('list');
    expect(chat()).toEqual(['chat covered false']);
    left = CHAT_ROOM_PX - 1;
    windows.opened('list');
    expect(chat()).toEqual(['chat covered true']);
    left = null;
    windows.opened('list');
    expect(chat()).toEqual(['chat covered false']);
  });

  it('moves the picture beside the open window, or as the window itself wants it', () => {
    let pair: ReturnType<NonNullable<WindowPart['picture']>> = null;
    const { windows, take } = setup(
      { id: 'closed', rect: () => null, left: () => null },
      { id: 'talk', rect: () => RECT, left: () => 320, picture: () => pair },
    );
    windows.arrange();
    expect(take()).toEqual(['picture 100,0 lit - left 320']);
    pair = { shift: { x: 0, y: 98 }, lit: { x: 720, y: 352 } };
    windows.arrange();
    expect(take()).toEqual(['picture 0,98 lit 720,352 left 320']);
  });

  it('knows who has the key and the focus', () => {
    let focus = false;
    const { windows, show, open } = setup(
      { id: 'talk', takesKey: true, hasFocus: () => focus },
      { id: 'other' },
    );
    expect(windows.takesKey).toBe(false);
    show('other');
    expect(windows.takesKey).toBe(false);
    show('talk');
    expect([windows.takesKey, windows.hasFocus]).toEqual([true, false]);
    focus = true;
    expect(windows.hasFocus).toBe(true);
    open.clear();
    expect(windows.takesKey).toBe(false);
  });

  it('changes nothing any more once the world is left', () => {
    const { windows, show, take } = setup({ id: 'a', dims: true, rect: () => RECT }, { id: 'b' });
    show('a');
    take();
    windows.leave();
    windows.closed('a');
    windows.opened('b');
    windows.arrange();
    expect(take()).toEqual([]);
  });

  it('refuses two windows of one name and a name nobody has', () => {
    expect(() => setup({ id: 'a' }, { id: 'a' })).toThrow('the same id');
    expect(() => setup({ id: 'a' }).windows.opened('b')).toThrow('"b"');
  });
});
