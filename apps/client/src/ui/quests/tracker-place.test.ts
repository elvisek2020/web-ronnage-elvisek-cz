import { describe, expect, it } from 'vitest';
import { listWidth, trackerPlace, type Box, type TrackerRoom } from './tracker-place';

const box = (left: number, top: number, right: number, bottom: number): Box => ({
  left,
  top,
  right,
  bottom,
});
/** 1280 × 720: the column under the minimap ends above the gauges. */
const column = box(972, 250, 1272, 566);
const room = (over: Partial<TrackerRoom> = {}): TrackerRoom => ({
  column,
  stone: null,
  list: { width: 216, height: 90 },
  lineWidth: 184,
  dock: box(12, 600, 412, 628),
  windows: [],
  ...over,
});

describe('place of the tracked quests (M4.18)', () => {
  it('is the list under the minimap while nothing is in the way', () => {
    expect(trackerPlace(room())).toEqual({ place: 'list', height: null });
    // A window beside the column.
    expect(trackerPlace(room({ windows: [box(300, 100, 1050, 640)] }))).toEqual({
      place: 'list',
      height: null,
    });
  });

  it('gets shorter above a window, and is one line when the first row has no room', () => {
    const over = (top: number) => trackerPlace(room({ windows: [box(700, top, 1272, 640)] }));
    expect(over(400)).toEqual({ place: 'list', height: 142 });
    expect(over(340)).toEqual({ place: 'line' });
    expect(over(280)).toEqual({ place: 'dock' });
  });

  it('is one narrow line beside a window that takes the width of the list', () => {
    expect(trackerPlace(room({ windows: [box(280, 60, 1080, 600)] }))).toEqual({ place: 'line' });
    expect(trackerPlace(room({ windows: [box(280, 60, 1100, 600)] }))).toEqual({ place: 'dock' });
  });

  it('is one line under a waystone panel, and docks when the panel fills the column', () => {
    expect(trackerPlace(room({ stone: 500 }))).toEqual({ place: 'line' });
    expect(trackerPlace(room({ stone: 530 }))).toEqual({ place: 'line' });
    expect(trackerPlace(room({ stone: 531 }))).toEqual({ place: 'dock' });
  });

  it('goes to the foot of the screen when a window lies over the chat, too', () => {
    const all = box(0, 0, 1280, 620);
    expect(trackerPlace(room({ windows: [all] }))).toEqual({ place: 'foot' });
    expect(trackerPlace(room({ windows: [box(0, 0, 1280, 602)] }))).toEqual({ place: 'dock' });
    expect(trackerPlace(room({ windows: [all], dock: null }))).toEqual({ place: 'foot' });
  });

  it('is as wide as the minimap beside the character window', () => {
    expect([listWidth(1280, true), listWidth(1280, false), listWidth(2150, false)]).toEqual([
      184, 216, 280,
    ]);
  });
});
