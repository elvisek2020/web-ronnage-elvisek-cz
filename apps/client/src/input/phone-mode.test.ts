import { describe, expect, it } from 'vitest';
import { bindPhoneMode, isPhone, isPhoneMode } from './phone-mode';

const device = (width: number, height: number, more = {}) => ({
  handheld: true,
  screen: { width, height },
  search: '',
  ...more,
});

describe('phone mode', () => {
  it('knows a phone by the short side of its screen, however it is held', () => {
    expect(isPhone(device(956, 440))).toBe(true);
    expect(isPhone(device(390, 844))).toBe(true);
    expect(isPhone(device(744, 1133))).toBe(false);
    expect(isPhone(device(1376, 1032))).toBe(false);
  });

  it('never takes a computer for one, whatever its screen says', () => {
    expect(isPhone(device(800, 500, { handheld: false }))).toBe(false);
    expect(isPhone(device(0, 0))).toBe(false);
  });

  it('does what the address says', () => {
    expect(isPhone(device(1920, 1080, { handheld: false, search: '?phone=1' }))).toBe(true);
    expect(isPhone(device(956, 440, { search: '?phone=0' }))).toBe(false);
  });

  it('writes one class', () => {
    const classes = new Set<string>();
    const classList = {
      toggle: (name: string, force?: boolean) => {
        if (force) classes.add(name);
        else classes.delete(name);
        return force === true;
      },
    } as unknown as DOMTokenList;
    bindPhoneMode({ classList }, device(956, 440));
    expect([...classes]).toEqual(['is-phone']);
    expect(isPhoneMode()).toBe(true);
    bindPhoneMode({ classList }, device(1376, 1032));
    expect(classes.size).toBe(0);
    expect(isPhoneMode()).toBe(false);
  });
});
