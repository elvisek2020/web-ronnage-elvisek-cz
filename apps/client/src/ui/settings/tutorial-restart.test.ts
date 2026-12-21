import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canRestartTutorial,
  restartTutorialFromSettings,
  setTutorialRestartHandler,
} from './tutorial-restart';

afterEach(() => setTutorialRestartHandler(null));

describe('tutorial restart handler (M4.6)', () => {
  it('runs the registered handler', () => {
    expect(canRestartTutorial()).toBe(false);
    expect(restartTutorialFromSettings()).toBe(false);
    const handler = vi.fn();
    setTutorialRestartHandler(handler);
    expect(canRestartTutorial()).toBe(true);
    expect(restartTutorialFromSettings()).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
