import { Scene, type Material } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  drawPatiently,
  mustBeSeen,
  PATIENCE_MS,
  type PatientRenderer,
  type PatientShaders,
} from './patient-shaders';

/** What three r187 does in `renderBufferDirect`, as far as `patient-shaders.ts` leans on it. */
class Program {
  usedTimes = 1;
  ready = false;
  asked = false;
  constructor(readonly name: string) {}
  isReady = () => this.ready;
}
interface State {
  currentProgram?: Program;
  uniformsList?: unknown;
  lightsStateVersion?: number;
  __version?: number;
}

let programs: Program[];
let picture: string[];
let lights: number;
let nowMs: number;
let covered: boolean;
let patient: PatientShaders;
let renderer: PatientRenderer;
const world = new Scene();

const material = (look: string) =>
  ({ look, version: 0, userData: {} }) as unknown as Material & { look: string };
/** One draw call of the thing for the world, `null` = its shadow. */
const draw = (of: Material, scene: Scene | null = world) =>
  (renderer.renderBufferDirect as (...call: unknown[]) => void)(null, scene, null, of, {}, null);
const programOf = (name: string) => programs.find((program) => program.name === name)!;
const frame = (...things: Material[]) => {
  picture = [];
  for (const thing of things) draw(thing);
  patient.frameDrawn();
  nowMs += 100;
  return picture;
};

beforeEach(() => {
  programs = [];
  picture = [];
  lights = 1;
  nowMs = 0;
  covered = false;
  const states = new Map<unknown, State>();
  const debug = { checkShaderErrors: true };
  renderer = {
    debug,
    properties: {
      get: (of) => states.get(of) ?? (states.set(of, {}), states.get(of)),
    },
    info: { programs },
    extensions: { has: () => true },
    renderBufferDirect(_camera, _scene, _geometry, of) {
      const { look, version } = of as unknown as { look: string; version: number };
      const state = states.get(of) ?? (states.set(of, {}), states.get(of)!);
      if (state.__version !== version || state.lightsStateVersion !== lights) {
        state.__version = version;
        const name = `${look}|${lights}`;
        let program = programOf(name);
        if (!program) programs.push((program = new Program(name)));
        state.lightsStateVersion = lights;
        state.currentProgram = program;
        state.uniformsList = null;
      }
      const program = state.currentProgram!;
      // `getUniforms`: the first time three asks the card, which stops the page until the program is there.
      if (!program.asked) {
        void debug.checkShaderErrors;
        program.asked = true;
        if (!program.ready) picture.push('STOP');
      }
      picture.push(program.name);
    },
  };
  patient = drawPatiently(
    renderer,
    world,
    () => !covered,
    () => nowMs,
  );
});

describe('drawPatiently', () => {
  it('leaves a thing out until its program is ready, and the picture goes on', () => {
    const [wolf, tree] = [material('wolf'), material('tree')];
    expect(frame(wolf, tree)).toEqual([]);
    programOf('tree|1').ready = true;
    expect(frame(wolf, tree)).toEqual(['tree|1']);
    expect(patient.waiting).toBe(1);
    programOf('wolf|1').ready = true;
    expect(frame(wolf, tree)).toEqual(['wolf|1', 'tree|1']);
    expect(patient.waiting).toBe(0);
  });

  it('draws at once what somebody else made ready', () => {
    const wolf = material('wolf');
    frame(wolf);
    programOf('wolf|1').ready = true;
    frame(wolf);
    expect(frame(material('wolf'))).toEqual(['wolf|1']);
  });

  it('keeps the old look until the new one is ready', () => {
    const body = material('body');
    frame(body);
    programOf('body|1').ready = true;
    frame(body);
    body.look = 'ghost';
    (body as { version: number }).version = 1;
    expect(frame(body)).toEqual(['body|1']);
    expect(frame(body)).toEqual(['body|1']);
    programOf('ghost|1').ready = true;
    expect(frame(body)).toEqual(['ghost|1']);
  });

  it('never draws the look of other lamps: a new quality shows it when it is ready', () => {
    const body = material('body');
    frame(body);
    programOf('body|1').ready = true;
    frame(body);
    lights = 2;
    (body as { version: number }).version = 1;
    expect(frame(body)).toEqual([]);
    programOf('body|2').ready = true;
    expect(frame(body)).toEqual(['body|2']);
  });

  it('stops as before where nothing may be missing: behind the loading screen, in a full-screen pass, after a long wait', () => {
    covered = true;
    expect(frame(material('a'))).toEqual(['STOP', 'a|1']);
    covered = false;
    picture = [];
    draw(material('pass'), {} as Scene);
    expect(picture).toEqual(['STOP', 'pass|1']);
    const lost = material('lost');
    expect(frame(lost)).toEqual([]);
    nowMs += PATIENCE_MS;
    expect(frame(lost)).toEqual(['STOP', 'lost|1']);
  });

  it('waits for one whole picture when everything looks different: the world is never empty', () => {
    const [body, tree] = [material('body'), material('tree')];
    covered = true;
    frame(body, tree);
    covered = false;
    lights = 2;
    patient.drawWhole();
    expect(frame(body, tree)).toEqual(['STOP', 'body|2', 'STOP', 'tree|2']);
    expect(frame(material('wolf'))).toEqual([]);
  });

  it('never leaves out what has to be seen', () => {
    const mark = material('mark');
    mustBeSeen(mark);
    expect(frame(mark)).toEqual(['STOP', 'mark|1']);
  });

  it('a shadow waits too, but never takes the look of something else', () => {
    const depth = material('depth');
    draw(depth, null);
    expect(picture).toEqual([]);
    programOf('depth|1').ready = true;
    // The card is not asked again at once.
    draw(depth, null);
    expect(picture).toEqual([]);
    nowMs += 100;
    draw(depth, null);
    expect(picture).toEqual(['depth|1']);
    depth.look = 'depth of a skin';
    (depth as { version: number }).version = 1;
    picture = [];
    draw(depth, null);
    expect(picture).toEqual([]);
  });

  it('keeps every program for good, once', () => {
    const wolf = material('wolf');
    frame(wolf);
    frame(wolf, material('tree'));
    frame(wolf);
    expect(programs.map(({ usedTimes }) => usedTimes)).toEqual([2, 2]);
  });

  it('forgets what went away while it waited', () => {
    frame(material('wolf'));
    expect(patient.waiting).toBe(1);
    nowMs += 2000;
    frame();
    expect(patient.waiting).toBe(0);
  });

  it('other errors are errors', () => {
    const inner = renderer.renderBufferDirect;
    expect(() => draw(null as never)).toThrow();
    expect(renderer.renderBufferDirect).toBe(inner);
  });
});
