import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  MIN_HEIGHT,
  MIN_WIDTH,
  readStateFile,
  restoreWindowState,
  writeStateFile,
} from '../src/window-state.js';

const MAIN = { x: 0, y: 25, width: 1728, height: 1050 };
const LIMITS = { minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT };
const SECOND = { x: 1728, y: 0, width: 2560, height: 1400 };

describe('restoreWindowState', () => {
  it('centres a window of a sensible size on the first start', () => {
    for (const raw of [null, 'x', 5, {}, { x: 10, y: 10 }, { width: 'a', height: null }]) {
      assert.deepEqual(restoreWindowState(raw, [MAIN]), {
        width: 1440,
        height: 900,
        maximized: false,
        fullScreen: false,
        ...LIMITS,
      });
    }
  });

  it('keeps the place on every display', () => {
    const saved = { x: 1900, y: 40, width: 2000, height: 1200, maximized: false, fullScreen: true };
    assert.deepEqual(restoreWindowState(saved, [MAIN, SECOND]), { ...saved, ...LIMITS });
  });

  it('centres the window when its display is gone or its title bar cannot be reached', () => {
    const saved = { x: 1900, y: 40, width: 2000, height: 1200, maximized: true, fullScreen: false };
    assert.deepEqual(restoreWindowState(saved, [MAIN]), {
      width: 1728,
      height: 1050,
      maximized: true,
      fullScreen: false,
      ...LIMITS,
    });
    for (const place of [
      { x: 100, y: -400 },
      { x: 100, y: 1070 },
      { x: -1400, y: 100 },
      { x: 1700, y: 100 },
    ]) {
      const state = restoreWindowState({ ...place, width: 1440, height: 900 }, [MAIN]);
      assert.equal(state.x, undefined, JSON.stringify(place));
    }
  });

  it('never goes below the minimum or above the display', () => {
    const tiny = restoreWindowState({ x: 10, y: 30, width: 1, height: -5 }, [MAIN]);
    assert.deepEqual([tiny.width, tiny.height], [MIN_WIDTH, MIN_HEIGHT]);
    const huge = restoreWindowState({ x: 0, y: 25, width: 1e9, height: 1e9 }, [MAIN]);
    assert.deepEqual([huge.width, huge.height], [MAIN.width, MAIN.height]);
    const nan = restoreWindowState({ x: 0, y: 25, width: Number.NaN, height: 900 }, [MAIN]);
    assert.equal(nan.width, 1440);
  });

  it('fits a display that is smaller than the usual minimum (1366 × 768 at 125 %)', () => {
    const small = { x: 0, y: 0, width: 1093, height: 574 };
    for (const raw of [null, { x: 0, y: 0, width: 1440, height: 900 }]) {
      const { width, height, minWidth, minHeight } = restoreWindowState(raw, [small]);
      assert.deepEqual([width, height, minWidth, minHeight], [1093, 574, MIN_WIDTH, 574]);
    }
  });
});

describe('state file', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ronnage-desktop-'));
  after(() => rmSync(folder, { recursive: true }));

  it('survives a missing and a damaged file', () => {
    assert.equal(readStateFile(join(folder, 'missing.json')), null);
    writeFileSync(join(folder, 'broken.json'), '{"x":');
    assert.equal(readStateFile(join(folder, 'broken.json')), null);
  });

  it('writes the whole file and leaves no temporary one', () => {
    const file = join(folder, 'state.json');
    const state = { x: 1, y: 2, width: 1440, height: 900, maximized: false, fullScreen: true };
    writeStateFile(file, state);
    writeStateFile(file, state);
    assert.deepEqual(readStateFile(file), state);
    assert.deepEqual(readdirSync(folder).sort(), ['broken.json', 'state.json']);
    writeStateFile(join(folder, 'no', 'such', 'folder.json'), state); // does not throw
  });
});
