/**
 * Nobody waits for a shader (docs/modules/client-render-world.md „Bez zaseknutí“). three asks a new program for its uniforms in the very draw call
 * that needs it first, and that question stops the page until the card has compiled it: 1 to 2 s in Safari for one body in new clothes. Here such a
 * draw call is left out, the picture goes on, and the thing is drawn as soon as its program is ready. Something that is on the picture
 * already and only changes its look (a body that begins to fade) keeps the old look until then, so nothing ever blinks.
 *
 * It leans on three r187: `renderBufferDirect` is called through the renderer, `debug.checkShaderErrors` is read right before the first question,
 * and the maps of `renderer.properties` say which program a material has. ADR 0013 pins three; `patient-shaders.test.ts` plays those three places.
 */
import type { Material, Scene, WebGLRenderer } from 'three';

/** After this long the old way takes over: the page stops until the program is there (ms). */
export const PATIENCE_MS = 10_000;

/** The parts of three's `WebGLProgram` this asks. */
interface Program {
  isReady(): boolean | null;
  usedTimes: number;
}
/** What `renderer.properties` knows about a material. */
interface MaterialState {
  currentProgram?: Program;
  uniformsList?: unknown;
  lightsStateVersion?: number;
  __version?: number;
}
interface Waiting {
  /** The look it had before, null = it was not on the picture. */
  readonly old: Program | null;
  readonly version: number;
  readonly next: Program;
  /** It was to be drawn then (ms). */
  triedMs: number;
}

type Draw = WebGLRenderer['renderBufferDirect'];
export type PatientRenderer = Pick<WebGLRenderer, 'renderBufferDirect'> & {
  debug: { checkShaderErrors: boolean };
  properties: { get(object: unknown): unknown };
  info: { programs: unknown[] | null };
  extensions: { has(name: string): boolean };
};

/** One program is asked about so often (ms): in Safari even that question waits for whatever the card is busy with. */
const ASK_MS = 50;
/** Nobody wanted to draw it for so long (ms): it is not waited for any more. */
const GONE_MS = 1_000;

const NOT_READY = new Error('the program is not ready');

/** What hurts, and where one is safe, is never left out: rather the page stops for a moment, as it always did. */
export function mustBeSeen(material: Material): void {
  material.userData.mustBeSeen = true;
}

export interface PatientShaders {
  /** Materials that waited for their program in the last frame (tests, debug). */
  readonly waiting: number;
  /**
   * Everything looks different now (another quality, the browser gave the picture back): without this the whole world would be gone until its shaders
   * are there. The next picture is complete, the page waits for it.
   */
  drawWhole(): void;
  /** The next picture is a complete one. */
  readonly whole: boolean;
  /** After every drawn frame: programs made so far are kept for good. */
  frameDrawn(): void;
}

/**
 * @param scene the world: only what is drawn for it (and its shadows) may be missing for a moment, a full-screen pass never.
 * @param seen nobody sees the picture: nothing is left out, the loading screen waits for everything.
 */
export function drawPatiently(
  renderer: PatientRenderer,
  scene: Scene,
  seen: () => boolean,
  now: () => number = () => performance.now(),
): PatientShaders {
  const { debug } = renderer;
  const checks = debug.checkShaderErrors;
  const waiting = new Map<Material, Waiting>();
  /** Since when a program is waited for, and when it was asked last. */
  const since = new WeakMap<Program, { readonly fromMs: number; askedMs: number }>();
  const kept = new WeakSet<Program>();
  let keptOf: unknown[] | null = null;
  let keptCount = 0;
  /** The material that is being drawn and may be left out. */
  let drawn: Material | null = null;
  let whole = false;
  // three makes these anew when the browser gives the context back: always the ones of now.
  const stateOf = (material: Material) => renderer.properties.get(material) as MaterialState;

  const isWaitedFor = (program: Program): boolean => {
    const nowMs = now();
    const wait = since.get(program);
    if (wait && nowMs - wait.fromMs >= PATIENCE_MS) return false;
    if (wait && nowMs - wait.askedMs < ASK_MS) return true;
    // Null = the context is gone, nothing will ever be ready.
    if (program.isReady() !== false) return false;
    if (wait) wait.askedMs = nowMs;
    else since.set(program, { fromMs: nowMs, askedMs: nowMs });
    return true;
  };

  // Without the extension every program says it is ready, and three stops as it always did.
  if (renderer.extensions.has('KHR_parallel_shader_compile')) {
    Object.defineProperty(debug, 'checkShaderErrors', {
      configurable: true,
      get() {
        const program = drawn && stateOf(drawn).currentProgram;
        if (program && isWaitedFor(program)) throw NOT_READY;
        return checks;
      },
    });
  }

  const draw: Draw = renderer.renderBufferDirect.bind(renderer);
  /** False = its program is not ready. */
  const tryDraw = (...call: Parameters<Draw>): boolean => {
    const outer = drawn;
    drawn = call[3];
    try {
      draw(...call);
      return true;
    } catch (error) {
      if (error !== NOT_READY) throw error;
      return false;
    } finally {
      drawn = outer;
    }
  };

  renderer.renderBufferDirect = (...call) => {
    const material = call[3];
    const of = call[1] as Scene | null;
    // `null` = the shadow of something.
    if (whole || !seen() || (of !== scene && of !== null) || material.userData.mustBeSeen === true)
      return draw(...call);
    const state = stateOf(material);
    const { currentProgram: before, lightsStateVersion, __version } = state;
    if (tryDraw(...call)) {
      if (waiting.size > 0) waiting.delete(material);
      return;
    }
    const next = state.currentProgram!;
    let wait = waiting.get(material);
    if (wait?.next !== next) {
      const { version } = material;
      // Only a changed look has an old one: the same material on another kind of body needs its own program, and so does another number of
      // lights or shadows (a new quality), whose old program would ask for lamps that are gone.
      const changed = __version !== version && lightsStateVersion === state.lightsStateVersion;
      const old = changed && before && before !== next ? before : null;
      waiting.set(material, (wait = { old, version, next, triedMs: 0 }));
    }
    wait.triedMs = now();
    // A shadow may be missing, one of the wrong body may not be there.
    if (wait.old === null || of === null) return;
    state.currentProgram = wait.old;
    state.uniformsList = null;
    tryDraw(...call);
    state.currentProgram = next;
    state.uniformsList = null;
  };

  return {
    get waiting() {
      return waiting.size;
    },
    get whole() {
      return whole;
    },
    drawWhole() {
      whole = true;
    },
    /**
     * three throws a program away with the last material that used it: when the only wolf around is gone, the next one would wait for its shader
     * again. There are some two hundred of them in the whole game, so every one stays.
     */
    frameDrawn() {
      whole = false;
      // Things that went away while they waited.
      for (const [material, { triedMs }] of waiting)
        if (now() - triedMs > GONE_MS) waiting.delete(material);
      const { programs } = renderer.info;
      if (!programs || (programs === keptOf && programs.length === keptCount)) return;
      for (const program of programs as Program[]) {
        if (kept.has(program)) continue;
        kept.add(program);
        program.usedTimes += 1;
      }
      keptOf = programs;
      keptCount = programs.length;
    },
  };
}
