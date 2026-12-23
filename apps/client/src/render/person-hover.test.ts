import { describe, expect, it } from 'vitest';
import { PersonHover } from './person-hover';

/** The container with one canvas of 200 × 100 px at the origin. */
function container() {
  const listeners = new Map<string, (event: unknown) => void>();
  const classes = new Set<string>();
  const element = {
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
    querySelector: () => ({
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }),
    }),
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    },
  };
  const fire = (type: string, event: object = {}) => listeners.get(type)?.(event);
  return { element: element as unknown as HTMLElement, fire, classes, listeners };
}

describe('person under the pointer (M6)', () => {
  it('asks once per move and again while the pointer rests', () => {
    const { element, fire } = container();
    const hover = new PersonHover(element);
    expect(hover.due(0)).toBeNull();
    fire('pointermove', { clientX: 150, clientY: 25, buttons: 0 });
    expect(hover.due(10)).toEqual({ ndcX: 0.5, ndcY: 0.5 });
    expect(hover.due(20)).toBeNull();
    expect(hover.due(300)).toEqual({ ndcX: 0.5, ndcY: 0.5 });
  });

  it('sees nobody during a camera drag and after leaving the world', () => {
    const { element, fire } = container();
    const hover = new PersonHover(element);
    fire('pointermove', { clientX: 1, clientY: 1, buttons: 2 });
    expect(hover.due(0)).toBe('none');
    fire('pointerleave');
    expect(hover.due(1)).toBe('none');
    expect(hover.due(5000)).toBeNull();
  });

  it('shows the pointer cursor through a class and cleans up', () => {
    const { element, classes, listeners } = container();
    const hover = new PersonHover(element);
    hover.show(true);
    expect([...classes]).toEqual(['viewport--person']);
    hover.dispose();
    expect(classes.size + listeners.size).toBe(0);
  });
});
