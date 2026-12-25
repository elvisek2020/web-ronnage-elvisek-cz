import { describe, expect, it } from 'vitest';
import { clientSystem, isPad, isTablet } from './client-system';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';
const of = (userAgent: string, maxTouchPoints = 0) => clientSystem({ userAgent, maxTouchPoints });

describe('clientSystem', () => {
  it('knows the computers the app exists for', () => {
    const mac = { kind: 'browser', system: 'mac' };
    expect(of(`${MAC}/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`)).toEqual(mac);
    expect(of(`${MAC}/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36`)).toEqual(mac);
    expect(of(`${WIN} Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0`, 10)).toEqual({
      kind: 'browser',
      system: 'win',
    });
  });

  it('offers nothing to phones, tablets and other systems', () => {
    for (const [userAgent, touch] of [
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148 Safari/604.1', 5],
      [`${MAC}/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`, 5], // iPad
      ['Mozilla/5.0 (Linux; Android 16; Pixel) Chrome/150.0.0.0 Mobile Safari/537.36', 5],
      ['Mozilla/5.0 (X11; Linux x86_64) Chrome/150.0.0.0 Safari/537.36', 0],
      ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/150.0.0.0 Safari/537.36', 0],
      ['Mozilla/5.0 (Windows NT 6.1; Win64; x64) Chrome/109.0.0.0 Safari/537.36', 0],
      ['', 0],
    ] as const) {
      expect(of(userAgent, touch), userAgent).toEqual({ kind: 'other' });
    }
  });

  it('recognises the app itself on both systems, the development build too', () => {
    const end = 'Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36';
    const shell = { kind: 'shell', version: '1.2.3' };
    expect(of(`${MAC}/537.36 (KHTML, like Gecko) RonnAge/1.2.3 ${end}`)).toEqual(shell);
    expect(of(`${WIN} RonnAge/1.2.3 ${end}`, 10)).toEqual(shell);
    expect(of(`${WIN} RonnAgeDev/1.2.3 ${end}`)).toEqual(shell);
  });

  it('tells a tablet from a notebook with a touch screen, and an iPad from the rest (M6.7)', () => {
    const kind = (userAgent: string, maxTouchPoints: number) => {
      const client = { userAgent, maxTouchPoints };
      return `${isTablet(client) ? 'tablet' : '-'} ${isPad(client) ? 'pad' : '-'}`;
    };
    expect(kind(`${MAC}/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`, 5)).toBe(
      'tablet pad',
    );
    expect(kind(`${MAC}/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`, 0)).toBe('- -');
    expect(kind('Mozilla/5.0 (Linux; Android 16; Pixel Tablet) Chrome/150.0.0.0', 5)).toBe(
      'tablet -',
    );
    expect(kind(`${WIN} Chrome/150.0.0.0 Safari/537.36`, 10)).toBe('- -');
    expect(kind('Mozilla/5.0 (X11; Linux x86_64) Chrome/150.0.0.0 Safari/537.36', 10)).toBe('- -');
  });
});
