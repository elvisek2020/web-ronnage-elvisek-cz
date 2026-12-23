import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDocument, type FakeElement } from './admin/test-dom';
import { createWorldLoading, ENTRY_FADE_MS, SLOW_MS } from './world-loading';
import type { LoadingShares } from './world-loading-model';

// The picture and the logo are probed with real images; they are not the subject here.
vi.mock('./backdrop', async () => {
  const { el } = await import('./dom');
  return {
    createBackdrop: () => ({ element: el('div'), set: () => undefined }),
    createLogo: () => el('div'),
  };
});

function setup(shares: LoadingShares = { assets: 0.5 }) {
  const loading = createWorldLoading({
    t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
    progress: () => shares,
    back: () => undefined,
  });
  const root = loading.element as unknown as FakeElement;
  const find = (className: string): FakeElement => {
    const queue = [root];
    for (let node = queue.shift(); node; node = queue.shift()) {
      if (node.className.split(' ').includes(className)) return node;
      queue.push(...node.children);
    }
    throw new Error(className);
  };
  return { loading, find };
}

describe('world loading screen (M4.15 §5.1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installFakeDocument();
  });
  afterEach(() => vi.useRealTimers());

  it('says why the connection failed and offers the way back at once', () => {
    const { loading, find } = setup();
    loading.showEntry();
    const stage = find('world-loading__stage');
    const slow = find('world-loading__slow');
    expect([stage.textContent, slow.hidden]).toEqual(['ui.world_loading.assets', true]);
    loading.setProblem('server down');
    expect([stage.textContent, slow.hidden]).toEqual(['server down', false]);
    expect(find('world-loading__slow-text').textContent).toBe('ui.world_loading.retry');
    vi.advanceTimersByTime(1000);
    expect(stage.textContent).toBe('server down');
    loading.setProblem(null);
    expect([stage.textContent, slow.hidden]).toEqual(['ui.world_loading.assets', true]);
    vi.advanceTimersByTime(SLOW_MS);
    expect(find('world-loading__slow-text').textContent).toBe('ui.world_loading.slow');
    expect(slow.hidden).toBe(false);
  });

  it('shows the full bar before it fades, and lets the input through meanwhile', () => {
    const { loading, find } = setup();
    loading.showEntry();
    expect(loading.entering).toBe(true);
    loading.finishEntry();
    expect(loading.entering).toBe(false);
    expect(find('world-loading__percent').textContent).toContain('"pct":100');
    const root = loading.element as unknown as FakeElement;
    expect(root.classList.contains('world-loading--leaving')).toBe(false);
    vi.advanceTimersByTime(100);
    expect(root.classList.contains('world-loading--leaving')).toBe(true);
    vi.advanceTimersByTime(ENTRY_FADE_MS);
    expect(loading.element.hidden).toBe(true);
  });

  it('has no problem to show outside of the entry', () => {
    const { loading } = setup();
    loading.setProblem('server down');
    expect(loading.element.hidden).toBe(true);
  });
});
