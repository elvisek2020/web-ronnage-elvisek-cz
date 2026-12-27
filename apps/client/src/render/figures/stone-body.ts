/**
 * P4 (docs/milestones/T2.md §7.4): the creature that is a stone (`appearance.model: stone`). The slab stands in the pool at the end of the chain for everybody
 * (`render/tide/landmarks.ts`), so nothing is drawn here a second time: only its size, for the name, the target frame and the click.
 */
import { Group } from 'three';
import type { MobBody } from './mob-body';

export const STONE_MODEL = 'stone';

export class StoneBody implements MobBody {
  readonly root = new Group();
  readonly height = 4.6;
  readonly radius = 1.5;
  readonly modelShown = false;
  readonly bodyShown = true;
  readonly animated = false;
  setModels(): void {}
  setCastShadow(): void {}
  attack(): void {}
  hit(): void {}
  setDead(): void {}
  update(): void {}
  dispose(): void {
    this.root.removeFromParent();
  }
}
