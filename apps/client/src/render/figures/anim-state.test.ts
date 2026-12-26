import { describe, expect, it } from 'vitest';
import {
  AnimStateMachine,
  attackTimeScale,
  deadElapsedS,
  nextBase,
  runClipTimeScale,
  type AnimOutput,
  type AnimRules,
  type LogicalClip,
} from './anim-state';

const RULES: AnimRules = {
  runSpeedMps: 3,
  idleSpeedMps: 0.2,
  crossfadeS: 0.18,
  attackMaxSpeedup: 2.5,
};

const LENGTHS: Record<LogicalClip, number | null> = {
  idle: 2,
  walk: 1,
  run: 0.8,
  attack: 1,
  hit: 0.4,
  death: 1.5,
};

function machine(lengths: Partial<Record<LogicalClip, number | null>> = {}) {
  const table = { ...LENGTHS, ...lengths };
  return new AnimStateMachine(RULES, (clip) => table[clip]);
}

/** Runs frames of `dtS` at a constant speed; returns the last non-null output. */
function run(
  m: AnimStateMachine,
  speed: number,
  fromMs: number,
  frames: number,
  dead = false,
): AnimOutput | null {
  let last: AnimOutput | null = null;
  for (let i = 0; i < frames; i += 1) {
    last = m.update(speed, dead, fromMs + i * 16, 0.016) ?? last;
  }
  return last;
}

describe('nextBase', () => {
  it('switches idle → walk → run with ±10 % hysteresis', () => {
    expect(nextBase('idle', 0.21, RULES)).toBe('idle');
    expect(nextBase('idle', 0.23, RULES)).toBe('walk');
    expect(nextBase('walk', 0.19, RULES)).toBe('walk');
    expect(nextBase('walk', 0.17, RULES)).toBe('idle');
    expect(nextBase('walk', 3.2, RULES)).toBe('walk');
    expect(nextBase('walk', 3.4, RULES)).toBe('run');
    expect(nextBase('run', 2.8, RULES)).toBe('run');
    expect(nextBase('run', 2.6, RULES)).toBe('walk');
    expect(nextBase('run', 0.1, RULES)).toBe('idle');
    expect(nextBase('idle', 5, RULES)).toBe('run');
  });

  it('walks instead of running without a run clip and ignores bad speeds', () => {
    expect(nextBase('idle', 5, RULES, false)).toBe('walk');
    expect(nextBase('walk', Number.NaN, RULES)).toBe('idle');
    expect(nextBase('run', -1, RULES)).toBe('idle');
  });
});

describe('attackTimeScale', () => {
  it('fits the clip into 90 % of the attack interval, clamped to 1 … max', () => {
    // 1 s clip, attacks every 0.8 s → 1 / 0.72 ≈ 1.39.
    expect(attackTimeScale(1, 800, 2.5)).toBeCloseTo(1 / 0.72);
    expect(attackTimeScale(1, 200, 2.5)).toBe(2.5);
    // Slow attacks never slow the clip down.
    expect(attackTimeScale(0.5, 1500, 2.5)).toBe(1);
  });

  it('uses 1 without a recent previous attack or with bad input', () => {
    expect(attackTimeScale(1, null, 2.5)).toBe(1);
    expect(attackTimeScale(1, 3000, 2.5)).toBe(1);
    expect(attackTimeScale(1, 0, 2.5)).toBe(1);
    expect(attackTimeScale(0, 500, 2.5)).toBe(1);
    expect(attackTimeScale(1, 500, 0.5)).toBe(1);
  });
});

describe('AnimStateMachine', () => {
  it('starts in idle and only reports changes', () => {
    const m = machine();
    expect(m.update(0, false, 0, 0.016)).toMatchObject({ clip: 'idle', loop: true });
    expect(m.update(0, false, 16, 0.016)).toBeNull();
  });

  it('walks and runs by the smoothed ground speed', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    expect(run(m, 1.5, 16, 60)).toMatchObject({ clip: 'walk', loop: true, restart: false });
    expect(run(m, 5, 1000, 60)).toMatchObject({ clip: 'run', fadeS: RULES.crossfadeS });
    expect(run(m, 0, 2000, 120)).toMatchObject({ clip: 'idle' });
    expect(m.clip).toBe('idle');
  });

  it('does not flicker on one noisy frame', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    run(m, 1.5, 16, 60);
    // A single frame without movement (interpolation hiccup) keeps walking.
    expect(m.update(0, false, 2000, 0.016)).toBeNull();
    expect(m.clip).toBe('walk');
  });

  it('plays an attack once and crossfades back to the base loop', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    m.attack(100);
    expect(m.update(0, false, 100, 0.016)).toMatchObject({
      clip: 'attack',
      loop: false,
      restart: true,
      timeScale: 1,
    });
    expect(m.update(0, false, 900, 0.016)).toBeNull();
    expect(m.update(0, false, 1101, 0.016)).toMatchObject({ clip: 'idle', restart: false });
  });

  it('speeds the attack up to the attack interval', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    m.attack(0);
    m.update(0, false, 0, 0.016);
    m.attack(600);
    const out = m.update(0, false, 600, 0.016);
    expect(out?.clip).toBe('attack');
    expect(out?.timeScale).toBeCloseTo(1 / 0.54);
  });

  it('plays hit unless an attack is running; an attack interrupts a hit', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    m.attack(0);
    m.update(0, false, 0, 0.016);
    m.hit(300);
    expect(m.update(0, false, 300, 0.016)).toBeNull();
    expect(m.clip).toBe('attack');
    // After the attack the hit can play.
    m.update(0, false, 1100, 0.016);
    m.hit(1200);
    expect(m.update(0, false, 1200, 0.016)).toMatchObject({ clip: 'hit', restart: true });
    m.attack(1300);
    expect(m.update(0, false, 1300, 0.016)?.clip).toBe('attack');
  });

  it('skips one-shots whose clip is missing', () => {
    const m = machine({ hit: null, attack: null });
    m.update(0, false, 0, 0.016);
    m.hit(10);
    m.attack(20);
    expect(m.update(0, false, 30, 0.016)).toBeNull();
    expect(m.clip).toBe('idle');
  });

  it('dies (clamped one-shot), ignores events while dead and respawns into idle', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    expect(m.update(0, true, 100, 0.016)).toMatchObject({ clip: 'death', loop: false });
    m.attack(200);
    m.hit(250);
    expect(run(m, 4, 300, 30, true)).toBeNull();
    expect(m.clip).toBe('death');
    expect(m.update(0, false, 5000, 0.016)).toMatchObject({
      clip: 'idle',
      fadeS: 0,
      restart: true,
    });
  });

  it('stays in the base loop when dying without a death clip', () => {
    const m = machine({ death: null });
    m.update(0, false, 0, 0.016);
    expect(m.update(0, true, 100, 0.016)).toBeNull();
    expect(m.clip).toBe('idle');
  });

  it('falls back to walk at run speed without a run clip', () => {
    const m = machine({ run: null });
    m.update(0, false, 0, 0.016);
    expect(run(m, 5, 16, 60)?.clip).toBe('walk');
  });
});

describe('deadElapsedS', () => {
  it('is null alive, the elapsed time dead and Infinity when unknown', () => {
    expect(deadElapsedS(false, 1000, 3000)).toBeNull();
    expect(deadElapsedS(true, 1000, 3500)).toBeCloseTo(2.5);
    expect(deadElapsedS(true, 4000, 3000)).toBe(0);
    expect(deadElapsedS(true, null, 3000)).toBe(Number.POSITIVE_INFINITY);
    expect(deadElapsedS(true, 1000, null)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('AnimStateMachine started dead (model swap)', () => {
  it('continues the death clip where it is instead of restarting it', () => {
    const m = new AnimStateMachine(RULES, (clip) => LENGTHS[clip], { deadElapsedS: 0.6 });
    expect(m.update(0, true, 5000, 0)).toEqual({
      clip: 'death',
      loop: false,
      fadeS: 0,
      timeScale: 1,
      restart: true,
      startAtS: 0.6,
    });
    expect(m.update(0, true, 5016, 0.016)).toBeNull();
    expect(m.clip).toBe('death');
  });

  it('lies still on the last frame when the death time is unknown', () => {
    const m = new AnimStateMachine(RULES, (clip) => LENGTHS[clip], {
      deadElapsedS: Number.POSITIVE_INFINITY,
    });
    expect(m.update(0, true, 0, 0)).toMatchObject({
      clip: 'death',
      startAtS: Number.POSITIVE_INFINITY,
    });
  });

  it('stands up on respawn and holds idle without a death clip', () => {
    const m = new AnimStateMachine(RULES, (clip) => LENGTHS[clip], { deadElapsedS: 1 });
    m.update(0, true, 0, 0);
    expect(m.update(0, false, 16, 0.016)).toMatchObject({ clip: 'idle', restart: true });
    const noDeath = new AnimStateMachine(
      RULES,
      (clip) => (clip === 'death' ? null : LENGTHS[clip]),
      {
        deadElapsedS: 1,
      },
    );
    expect(noDeath.update(0, true, 0, 0)).toMatchObject({ clip: 'idle', loop: true });
  });

  it('starts alive without the option', () => {
    const m = new AnimStateMachine(RULES, (clip) => LENGTHS[clip], { deadElapsedS: null });
    expect(m.update(0, false, 0, 0)).toMatchObject({ clip: 'idle' });
  });
});

describe('run clip time scale (M4.5)', () => {
  const RUN_RULES: AnimRules = { ...RULES, runClipSpeedMps: 5 };
  const runMachine = () => new AnimStateMachine(RUN_RULES, (clip) => LENGTHS[clip]);

  it('scales with the speed, clamped to 0.75 … 1.8, and is 1 without a reference', () => {
    expect(runClipTimeScale(5, 5)).toBe(1);
    expect(runClipTimeScale(7, 5)).toBeCloseTo(1.4);
    expect(runClipTimeScale(2, 5)).toBe(0.75);
    expect(runClipTimeScale(9, 5)).toBeCloseTo(1.8);
    expect(runClipTimeScale(20, 5)).toBe(1.8);
    expect(runClipTimeScale(7, null)).toBe(1);
    expect(runClipTimeScale(7, undefined)).toBe(1);
    expect(runClipTimeScale(Number.NaN, 5)).toBe(1);
  });

  it('enters the run loop at the scale of the current speed', () => {
    const m = runMachine();
    m.update(0, false, 0, 0.016);
    const output = run(m, 7, 16, 120);
    expect(output).toMatchObject({ clip: 'run', restart: false });
    expect(output?.timeScale).toBeCloseTo(1.4, 1);
  });

  it('updates the scale without restart or crossfade when the speed changes', () => {
    const m = runMachine();
    m.update(0, false, 0, 0.016);
    run(m, 5, 16, 120);
    expect(m.update(5, false, 3000, 0.016)).toBeNull();
    const faster = run(m, 7, 3016, 120);
    expect(faster).toMatchObject({ clip: 'run', restart: false, fadeS: 0, loop: true });
    expect(faster?.timeScale).toBeCloseTo(1.4, 1);
    // Small changes (≤ 0.05) are not re-emitted.
    expect(m.update(7.1, false, 6000, 0.016)).toBeNull();
    const slower = run(m, 5, 6016, 120);
    expect(slower?.timeScale).toBeCloseTo(1, 1);
  });

  it('keeps 1× without a reference speed and does not touch one-shots', () => {
    const m = machine();
    m.update(0, false, 0, 0.016);
    run(m, 5, 16, 120);
    expect(run(m, 7, 3000, 120)).toBeNull();
    const r = runMachine();
    r.update(0, false, 0, 0.016);
    run(r, 5, 16, 120);
    r.attack(3000);
    expect(r.update(7, false, 3016, 0.016)).toMatchObject({ clip: 'attack' });
    // While the attack plays, speed changes emit nothing.
    expect(r.update(7, false, 3100, 0.016)).toBeNull();
  });
});

describe('clips of its own (R2.2)', () => {
  const own = () => machine({ 'act:cast': 0.5, 'act:strike': 0.6, 'act:flee': 0.7 });

  it('plays one once instead of whatever goes on, and nothing a figure does not have', () => {
    const m = own();
    m.update(0, false, 0, 0.016);
    expect(m.act('act:strike', 100)).toBe(true);
    expect(m.update(0, false, 100, 0.016)).toMatchObject({ clip: 'act:strike', loop: false });
    m.hit(200);
    expect(m.update(0, false, 200, 0.016)).toBeNull();
    expect(m.update(0, false, 701, 0.016)).toMatchObject({ clip: 'idle' });
    expect(m.act('act:bell', 800)).toBe(false);
    expect(m.update(0, false, 800, 0.016)).toBeNull();
  });

  it('stays in a pose until it is let go, a blow comes out of it', () => {
    const m = own();
    m.update(0, false, 0, 0.016);
    m.hold('act:cast');
    expect(m.update(0, false, 16, 0.016)).toMatchObject({ clip: 'act:cast', loop: false });
    m.hold('act:cast');
    expect(run(m, 0, 32, 300)).toBeNull();
    m.release(5000);
    expect(m.update(0, false, 5000, 0.016)).toMatchObject({ clip: 'idle' });
    m.hold('act:cast');
    m.attack(6000);
    m.release(6001);
    expect(m.update(0, false, 6001, 0.016)).toMatchObject({ clip: 'attack' });
  });

  it('goes round in a loop, and the dead do nothing', () => {
    const m = own();
    m.update(0, false, 0, 0.016);
    m.hold('act:flee', true);
    expect(m.update(0, false, 16, 0.016)).toMatchObject({ clip: 'act:flee', loop: true });
    m.update(0, true, 32, 0.016);
    expect(m.act('act:strike', 48)).toBe(false);
    expect(m.hold('act:cast')).toBe(false);
  });
});
