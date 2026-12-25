/** The list of tracked quests: what the right button does, and that a long press of a finger is none. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { entry, logOf, testStore } from '../../quests/quest-fixture';
import { closePage, dispatch, openPage, type TraceElement } from '../../testing/fake-browser';
import { createQuestTracker } from './tracker';

describe('a quest in the list', () => {
  afterEach(closePage);

  it('goes with the right button of the mouse, never with a long press of a finger', () => {
    const page = openPage({ now: new Date('2026-12-25T07:00:00Z') });
    const { store } = testStore();
    const tracker = createQuestTracker({
      ...{ t: (key: string) => key, store, self: () => null, cameraBearing: () => 0 },
      open: () => {},
    });
    page.hud.append(tracker.element as never);
    store.applyLog(logOf({ active: [entry('quest.wolves')] }));
    store.setTracked('quest.wolves', true);
    const track = vi.spyOn(store, 'setTracked');
    const row = () => tracker.element.querySelector('.qt__name') as unknown as TraceElement;
    dispatch(row(), 'contextmenu', { button: 2, pointerType: 'touch' });
    expect(track).not.toHaveBeenCalled();
    dispatch(row(), 'contextmenu', { button: 2, pointerType: 'mouse' });
    expect(track.mock.calls).toEqual([['quest.wolves', false]]);
    tracker.destroy();
  });
});
