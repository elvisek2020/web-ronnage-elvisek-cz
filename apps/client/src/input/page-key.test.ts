import { describe, expect, it } from 'vitest';
import { defaultBindings, keySet, type KeyBindings } from './keymap';
import { bindPageKey, pageKeyName } from './page-key';

function setup(bindings: KeyBindings = defaultBindings()) {
  const view = new EventTarget();
  const page = Object.assign(new EventTarget(), { hidden: false });
  const world = { ready: true, typing: false, widget: false };
  const said: boolean[] = [];
  const key = bindPageKey(view, page, {
    bindings: () => bindings,
    ready: () => world.ready,
    held: (on) => void said.push(on),
    isTyping: () => world.typing,
    isWidget: () => world.widget,
  });
  const fire = (type: string, init: object = {}, at: EventTarget = view) => {
    const event = Object.assign(new Event(type), {
      code: '',
      repeat: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      ...init,
    });
    at.dispatchEvent(event);
  };
  const shift = (code = 'ShiftLeft', init: object = {}) =>
    fire('keydown', { code, shiftKey: true, ...init });
  return { key, view, page, world, said, fire, shift };
}

describe('the key of the other page', () => {
  it('holds from the press to the release, repeats and other keys change nothing', () => {
    const { said, fire, shift } = setup();
    shift();
    shift('ShiftLeft', { repeat: true });
    fire('keydown', { code: 'Digit1', shiftKey: true });
    fire('keyup', { code: 'Digit1', shiftKey: true });
    expect(said).toEqual([true]);
    fire('keyup', { code: 'ShiftLeft' });
    expect(said).toEqual([true, false]);
  });

  it('two Shifts are one key', () => {
    const { said, fire, shift } = setup();
    shift('ShiftLeft');
    shift('ShiftRight');
    fire('keyup', { code: 'ShiftLeft', shiftKey: true });
    expect(said).toEqual([true]);
    fire('keyup', { code: 'ShiftRight' });
    expect(said).toEqual([true, false]);
  });

  it('is nothing while somebody types, in a menu, with Ctrl, or on a control that wants Space', () => {
    const { said, world, shift } = setup();
    world.typing = true;
    shift();
    world.typing = false;
    world.ready = false;
    shift();
    world.ready = true;
    shift('ShiftLeft', { ctrlKey: true });
    // Held on from before: only a new press counts.
    shift('ShiftLeft', { repeat: true });
    expect(said).toEqual([]);
    const space = setup({ ...defaultBindings(), hotbar_page: ['Space', null] });
    space.world.widget = true;
    space.fire('keydown', { code: 'Space' });
    expect(space.said).toEqual([]);
    space.world.widget = false;
    space.fire('keydown', { code: 'Space' });
    expect(space.said).toEqual([true]);
  });

  it.each<[string, (s: ReturnType<typeof setup>) => void]>([
    ['a lost window', ({ fire }) => fire('blur')],
    [
      'a hidden page',
      ({ page, fire }) => {
        page.hidden = true;
        fire('visibilitychange', {}, page);
      },
    ],
    [
      'a menu',
      ({ world, key }) => {
        world.ready = false;
        key.check();
      },
    ],
    [
      'the chat',
      ({ world, fire }) => {
        world.typing = true;
        fire('focusin');
      },
    ],
    ['Cmd let go (macOS swallows the keyup)', ({ fire }) => fire('keyup', { code: 'MetaLeft' })],
    ['another key without Shift', ({ fire }) => fire('keydown', { code: 'Digit1' })],
    ['a click without Shift', ({ fire }) => fire('pointerdown', { pointerType: 'mouse' })],
    ['the end of the visit', ({ key }) => key.dispose()],
  ])('%s turns the page back', (_, happens) => {
    const s = setup();
    s.shift();
    happens(s);
    expect(s.said).toEqual([true, false]);
  });

  it('a finger beside a held Shift changes nothing, it may not know of the keyboard', () => {
    const { said, fire, shift, key } = setup();
    shift();
    fire('pointerdown', { pointerType: 'touch' });
    key.check();
    expect(said).toEqual([true]);
  });

  it('follows the bindings and is gone after dispose', () => {
    const own = setup({ ...defaultBindings(), hotbar_page: ['KeyQ', null] });
    own.shift();
    expect(own.said).toEqual([]);
    own.fire('keydown', { code: 'KeyQ' });
    // Not a Shift: that Shift is up says nothing about it.
    own.fire('keydown', { code: 'Digit1' });
    expect(own.said).toEqual([true]);
    own.key.dispose();
    own.fire('keydown', { code: 'KeyQ' });
    expect(own.said).toEqual([true, false]);
  });

  it('has a name: both Shifts are „Shift“', () => {
    const t = (key: string) => key;
    expect(pageKeyName(defaultBindings(), t)).toBe('ui.keybind.key.shift');
    const one: KeyBindings = { ...defaultBindings(), hotbar_page: ['ShiftRight', null] };
    expect(pageKeyName(one, t)).toBe('ui.keybind.key.shift_right');
    expect(pageKeyName({ ...defaultBindings(), hotbar_page: [null, 'KeyQ'] }, t)).toBe('Q');
    expect(pageKeyName(keySet('classic').bindings, t)).toBeNull();
  });
});
