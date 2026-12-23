/** Test fixtures of the first-steps guide (never imported by app code). */
import type { Tutorial } from '@ronnage/content-schema';
import type { TutorialKeyValueStorage } from './tutorial-storage';

/** The shipped guide's shape (content/tutorial.yaml) with every trigger type. */
export function testTutorial(): Tutorial {
  return {
    version: 1,
    auto_start_max_level: 3,
    steps: [
      {
        id: 'move',
        title_key: 'ui.tutorial.step.move.title',
        text_key: 'ui.tutorial.step.move.text',
        keys: {
          forward: 'move_forward',
          left: 'move_left',
          back: 'move_back',
          right: 'move_right',
        },
        trigger: { type: 'move', distance_m: 8 },
      },
      {
        id: 'run',
        title_key: 'ui.tutorial.step.run.title',
        text_key: 'ui.tutorial.step.run.text',
        keys: { run: 'run_hold', toggle: 'run_toggle' },
        trigger: { type: 'run', distance_m: 10 },
      },
      {
        id: 'target',
        title_key: 'ui.tutorial.step.target.title',
        text_key: 'ui.tutorial.step.target.text',
        keys: { target: 'tab_target' },
        trigger: { type: 'target' },
      },
      {
        id: 'attack',
        title_key: 'ui.tutorial.step.attack.title',
        text_key: 'ui.tutorial.step.attack.text',
        keys: { attack: 'hotbar_1' },
        trigger: { type: 'auto_attack' },
      },
      {
        id: 'map',
        title_key: 'ui.tutorial.step.map.title',
        text_key: 'ui.tutorial.step.map.text',
        keys: { map: 'map' },
        trigger: { type: 'open_panel', panel: 'map' },
      },
      {
        id: 'character',
        title_key: 'ui.tutorial.step.character.title',
        text_key: 'ui.tutorial.step.character.text',
        keys: { character: 'character' },
        trigger: { type: 'open_panel', panel: 'character' },
      },
    ],
  };
}

/** In-memory localStorage stand-in; `failWrites` makes `setItem` throw (quota). */
export class MemoryStorage implements TutorialKeyValueStorage {
  readonly map = new Map<string, string>();
  failWrites = false;
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('quota');
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}
