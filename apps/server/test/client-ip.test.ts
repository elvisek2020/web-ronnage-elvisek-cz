import { describe, expect, it } from 'vitest';
import { ipRateLimitKey } from '../src/http/client-ip';

describe('ipRateLimitKey', () => {
  it('keeps IPv4 addresses and non-addresses unchanged', () => {
    expect(ipRateLimitKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipRateLimitKey('unknown')).toBe('unknown');
    expect(ipRateLimitKey('not:an:address::zz')).toBe('not:an:address::zz');
  });

  it('maps IPv4-mapped IPv6 addresses to IPv4', () => {
    expect(ipRateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(ipRateLimitKey('::FFFF:cb00:7107')).toBe('203.0.113.7');
    expect(ipRateLimitKey('0:0:0:0:0:ffff:cb00:7107')).toBe('203.0.113.7');
  });

  it('groups IPv6 addresses by their /64 prefix', () => {
    const key = ipRateLimitKey('2001:db8:a:b::1');
    expect(key).toBe('2001:db8:a:b::/64');
    expect(ipRateLimitKey('2001:0db8:000a:000b:ffff:1:2:3')).toBe(key);
    expect(ipRateLimitKey('2001:DB8:A:B:1234::%eth0')).toBe(key);
    expect(ipRateLimitKey('2001:db8:a:c::1')).not.toBe(key);
    expect(ipRateLimitKey('::1')).toBe('0:0:0:0::/64');
  });

  it('groups them by /48 where wrong passwords count, IPv4 stays as it is', () => {
    expect(ipRateLimitKey('2001:db8:a:b::1', 48)).toBe('2001:db8:a::/48');
    expect(ipRateLimitKey('2001:db8:a:ff00::1', 48)).toBe('2001:db8:a::/48');
    expect(ipRateLimitKey('2001:db8:b:b::1', 48)).toBe('2001:db8:b::/48');
    expect(ipRateLimitKey('::ffff:203.0.113.7', 48)).toBe('203.0.113.7');
  });
});
