import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindTouchMode,
  isTouchMode,
  touchStart,
  whenTouch,
  type TouchModePage,
} from './touch-mode';

const IPAD = { touchPoints: 5, finePointer: false, search: '' };
const COMPUTER = { touchPoints: 0, finePointer: true, search: '' };
const NOTEBOOK = { touchPoints: 10, finePointer: true, search: '' };

function page(device: Pick<TouchModePage, 'touchPoints' | 'finePointer' | 'search'>) {
  const classes = new Set<string>();
  const listeners = new Map<string, (event: unknown) => void>();
  const typing = {} as EventTarget;
  bindTouchMode({
    ...device,
    root: { classList: { add: (name: string) => void classes.add(name) } as DOMTokenList },
    window: {
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        void listeners.set(type, listener),
      removeEventListener: (type: string) => void listeners.delete(type),
    },
    gameKey: (code) => code === 'KeyF',
    isTyping: (target) => target === typing,
  });
  return {
    classes,
    listeners,
    pointer: (pointerType: string) => listeners.get('pointerdown')?.({ pointerType }),
    key: (code: string, inField = false) =>
      listeners.get('keydown')?.({ code, target: inField ? typing : null }),
  };
}

describe('touch mode (M6.7)', () => {
  beforeEach(() => void page(COMPUTER));

  it('is on from the start on a tablet, waits for the first finger beside a mouse, and an address decides', () => {
    expect(touchStart(IPAD)).toBe('on');
    expect(touchStart(COMPUTER)).toBe('off');
    expect(touchStart(NOTEBOOK)).toBe('first_finger');
    expect(touchStart({ ...IPAD, finePointer: true })).toBe('first_finger');
    // An iPad with a trackpad or a pencil: its page must not jump at the first touch.
    expect(touchStart({ ...IPAD, finePointer: true, tablet: true })).toBe('on');
    expect(touchStart({ ...IPAD, tablet: true, search: '?touch=0' })).toBe('off');
    // One point of touch is no tablet yet.
    expect(touchStart({ ...IPAD, touchPoints: 1 })).toBe('first_finger');
    expect(touchStart({ ...COMPUTER, search: '?debug=render&touch=1' })).toBe('on');
    expect(touchStart({ ...IPAD, search: '?touch=0' })).toBe('off');
  });

  it('binds nothing on a computer without a touch screen', () => {
    const { listeners, classes } = page(COMPUTER);
    expect([...listeners.keys()]).toEqual([]);
    expect([...classes]).toEqual([]);
    expect(isTouchMode()).toBe(false);
  });

  it('comes with the first finger, never with a mouse, and stays', () => {
    const notebook = page(NOTEBOOK);
    const run = vi.fn();
    const late = vi.fn();
    whenTouch(run);
    whenTouch(late)();
    notebook.pointer('mouse');
    notebook.pointer('pen');
    expect(isTouchMode()).toBe(false);
    notebook.pointer('touch');
    expect(isTouchMode()).toBe(true);
    expect([...notebook.classes]).toEqual(['is-touch']);
    expect(notebook.listeners.has('pointerdown')).toBe(false);
    expect(run).toHaveBeenCalledOnce();
    expect(late).not.toHaveBeenCalled();
    whenTouch(late);
    expect(late).toHaveBeenCalledOnce();
  });

  it('shows the keys again once a key of the game is pressed, not for what is written', () => {
    const { classes, key, listeners } = page(IPAD);
    key('KeyZ');
    key('KeyF', true);
    expect(classes.has('has-keys')).toBe(false);
    key('KeyF');
    expect(classes.has('has-keys')).toBe(true);
    expect(listeners.has('keydown')).toBe(false);
  });
});
