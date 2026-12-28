import { expect, it, vi } from 'vitest';
import { defaultBindings } from './keymap';
import { bindPartyKey } from './party-key';

it('P opens the window, but not while typing, with Cmd, on repeat or under a menu', () => {
  const target = new EventTarget();
  const toggle = vi.fn();
  let [ready, typing] = [true, false];
  const stop = bindPartyKey(target, {
    bindings: defaultBindings,
    ready: () => ready,
    toggle,
    isTyping: () => typing,
    isWidget: () => false,
  });
  const press = (code: string, over: object = {}) =>
    target.dispatchEvent(Object.assign(new Event('keydown'), { code, ...over }));
  press('KeyO');
  press('KeyP', { metaKey: true });
  press('KeyP', { repeat: true });
  typing = true;
  press('KeyP');
  [ready, typing] = [false, false];
  press('KeyP');
  expect(toggle).not.toHaveBeenCalled();
  ready = true;
  press('KeyP');
  expect(toggle).toHaveBeenCalledTimes(1);
  stop();
  press('KeyP');
  expect(toggle).toHaveBeenCalledTimes(1);
});
