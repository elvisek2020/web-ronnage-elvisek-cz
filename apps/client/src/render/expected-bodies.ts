/**
 * Bodies that will come soon (docs/modules/client-render-world.md „Bez zaseknutí“): the guardian of the fire before anybody looks into it,
 * whoever carries a fire once the bell has rung. A feature says who (`WorldView.expectPeople`), and only for what the character is about to see:
 * clothes stay out of every background queue. One of each is made out of sight: its files are loaded, its clothes joined, its shaders
 * compiled and its textures uploaded, a little in every frame, at last it is drawn twice far below the ground, too small for a single
 * pixel. When the real one comes, all of that is there and nothing stops.
 */
import { Group, type Object3D, type Scene } from 'three';
import type { MobBody } from './figures/mob-body';
import { worldCover } from './world-cover';

/** Below everything, and so small that it covers no pixel. */
const OUT_OF_SIGHT = { y: -400, scale: 0.001 } as const;
/** Pictures it is on: the first one uploads its shapes, the second one is the proof. */
const DRAWN_FRAMES = 2;

/** Longer than any model fades in (ms). */
const FADED_IN_MS = 5_000;
/** A model that came late begins to fade in: this one is past that, or its shaders would be those of a ghost. */
function stand(body: MobBody): void {
  const nowMs = performance.now();
  for (const atMs of [nowMs, nowMs + FADED_IN_MS]) body.update(0, atMs, 0, false, 1, true);
}

interface Expected {
  readonly body: MobBody;
  readonly hanger: Group;
  phase: 'loading' | 'preparing' | 'drawing' | 'ready';
  frames: number;
}

export interface ExpectedBodiesOptions {
  /** Null = nobody is known under that name. */
  readonly make: (templateId: string) => MobBody | null;
  /** `RenderView.prepare`. */
  readonly prepare: (thing: Object3D) => Promise<void>;
}

export class ExpectedBodies {
  private readonly wanted = new Map<string, readonly string[]>();
  private readonly bodies = new Map<string, Expected | null>();

  constructor(
    private readonly scene: Scene,
    private readonly options: ExpectedBodiesOptions,
  ) {}

  /** Everybody `by` expects now; an empty list = nobody any more. */
  expect(by: string, templateIds: readonly string[]): void {
    if (templateIds.length > 0) this.wanted.set(by, templateIds);
    else this.wanted.delete(by);
    const all = new Set([...this.wanted.values()].flat());
    for (const id of this.bodies.keys()) if (!all.has(id)) this.forget(id);
    for (const id of all) if (!this.bodies.has(id)) this.bodies.set(id, this.add(id));
  }

  /** True once the first picture of this one costs nothing (tests, debug). */
  isReady(templateId: string): boolean {
    return this.bodies.get(templateId)?.phase === 'ready';
  }

  /** Once a frame, before the picture. */
  update(): void {
    for (const one of this.bodies.values()) {
      if (one?.phase === 'loading' && one.body.bodyShown) {
        one.phase = 'preparing';
        stand(one.body);
        const draw = () => {
          one.phase = 'drawing';
          // Nobody looks at it: it has to be drawn all the same.
          one.hanger.traverse((node) => void (node.frustumCulled = false));
          one.hanger.visible = true;
        };
        this.options.prepare(one.hanger).then(draw, draw);
      } else if (
        one?.phase === 'drawing' &&
        // Behind a loading screen that still builds the scene nothing is drawn.
        worldCover() !== 'build' &&
        ++one.frames > DRAWN_FRAMES
      ) {
        one.phase = 'ready';
        // Its materials keep the shaders; the scene does not carry its bones along any more.
        one.hanger.removeFromParent();
      }
    }
  }

  /** The quality changed: everybody looks different. */
  again(): void {
    const all = [...this.bodies.keys()];
    for (const id of all) this.forget(id);
    for (const id of all) this.bodies.set(id, this.add(id));
  }

  clear(): void {
    this.wanted.clear();
    for (const id of [...this.bodies.keys()]) this.forget(id);
  }

  private add(templateId: string): Expected | null {
    const body = this.options.make(templateId);
    if (!body) return null;
    const hanger = new Group();
    hanger.name = `expected:${templateId}`;
    hanger.position.y = OUT_OF_SIGHT.y;
    hanger.scale.setScalar(OUT_OF_SIGHT.scale);
    hanger.visible = false;
    hanger.add(body.root);
    this.scene.add(hanger);
    return { body, hanger, phase: 'loading', frames: 0 };
  }

  private forget(templateId: string): void {
    const one = this.bodies.get(templateId);
    this.bodies.delete(templateId);
    if (!one) return;
    one.hanger.removeFromParent();
    one.body.dispose();
  }
}
