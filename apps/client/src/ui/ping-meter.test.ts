import { describe, expect, it } from 'vitest';
import { PING_WINDOW, PingMeter, pingBand } from './ping-meter';

describe('PingMeter', () => {
  it('has no value before the first sample', () => {
    const meter = new PingMeter();
    expect(meter.median).toBeNull();
    expect(meter.band).toBeNull();
  });

  it('takes the median of the last samples', () => {
    const meter = new PingMeter();
    meter.add(40);
    expect(meter.median).toBe(40);
    meter.add(60);
    expect(meter.median).toBe(50);
    meter.add(500);
    expect(meter.median).toBe(60);
    for (let i = 0; i < PING_WINDOW; i += 1) meter.add(300);
    expect(meter.median).toBe(300);
    expect(meter.band).toBe('bad');
  });

  it('ignores broken samples and resets', () => {
    const meter = new PingMeter();
    meter.add(Number.NaN);
    meter.add(-1);
    expect(meter.median).toBeNull();
    meter.add(80.6);
    expect(meter.median).toBe(81);
    meter.reset();
    expect(meter.median).toBeNull();
  });
});

describe('pingBand', () => {
  it('splits at 100 and 250 ms', () => {
    expect(pingBand(0)).toBe('good');
    expect(pingBand(99)).toBe('good');
    expect(pingBand(100)).toBe('ok');
    expect(pingBand(249)).toBe('ok');
    expect(pingBand(250)).toBe('bad');
  });
});
