import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { PLAYER_ACTIONS } from '../../host/tokens';
import { initialActionBarState } from '../action-bar';
import { byTestId, FakeElement, find, installFakeDocument } from '../admin/test-dom';
import type { BarView } from '../combat-hud';
import type { RunPill } from '../screens/world-hud';
import { stanceRow } from './stance-row';

let view: BarView | null = null;
let tellRun: ((pill: RunPill | null) => void) | null = null;
const said: string[] = [];
const row = new FakeElement('div');

beforeEach(installFakeDocument);
afterEach(() => vi.unstubAllGlobals());

it('sit and run order what the keys do and show what the server said (M6.7)', () => {
  const state = initialActionBarState('melee');
  const part = stanceRow({
    t: (key: string) => key,
    use: (token: unknown) =>
      token === PLAYER_ACTIONS && {
        toggleSit: () => said.push('sit'),
        toggleRun: () => said.push('run'),
      },
    hud: {
      mountStance: (element: FakeElement) => row.append(element),
      watchRun(tell: (pill: RunPill | null) => void) {
        tellRun = tell;
        tell(null);
        return () => (tellRun = null);
      },
      combat: {
        addView(added: BarView) {
          view = added;
          added.render(state);
          return () => (view = null);
        },
      },
    },
  } as unknown as WorldContext);
  const sit = find(row, byTestId('touch-sit'));
  const run = find(row, byTestId('touch-run'));
  const says = (button: FakeElement) =>
    ['aria-label', 'aria-pressed', 'aria-disabled'].map((name) => button.getAttribute(name));

  // Before the first `sit_state` and `run_state` of a room there is nothing to switch.
  sit.click();
  expect(said).toEqual([]);
  expect(run.hidden).toBe(true);

  state.sitState = { sitting: true, regenFactor: 3 };
  view!.render(state);
  tellRun!('running');
  expect(says(sit)).toEqual(['ui.basics.stand', 'true', 'false']);
  expect(says(run)).toEqual(['ui.run.running', 'true', 'false']);
  sit.click();
  run.click();
  expect(said).toEqual(['sit', 'run']);
  tellRun!('locked');
  expect([run.dataset.state, says(run)[0]]).toEqual(['locked', 'ui.run.locked']);
  tellRun!('walking');
  expect(says(run)).toEqual(['ui.run.walking', 'false', 'false']);

  state.dead = true;
  view!.render(state);
  sit.click();
  run.click();
  expect(said).toHaveLength(2);

  part.dispose?.();
  expect([view, tellRun, row.children.length]).toEqual([null, null, 0]);
});
