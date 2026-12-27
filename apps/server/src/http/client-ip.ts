import { isIPv4, isIPv6 } from 'node:net';
import type { Request } from 'express';

/** Longest IPv6 text form is 45 characters; anything longer is not an address. */
const MAX_IP_LENGTH = 64;

/**
 * Client address for rate limits and logs: `X-Real-IP` set by the public nginx (after realip),
 * else the socket address. The game port is never published directly (ADR 0003/0005), so the
 * header cannot be forged from outside the proxy chain.
 */
export function clientIp(req: Request): string {
  const header = req.headers['x-real-ip'];
  const value = (Array.isArray(header) ? header[0] : header)?.trim();
  if (value && value.length <= MAX_IP_LENGTH) return value;
  return req.socket.remoteAddress ?? 'unknown';
}

/** Per-IP rate-limit key of the request (see `ipRateLimitKey`). */
export function clientRateLimitKey(req: Request): string {
  return ipRateLimitKey(clientIp(req));
}

/**
 * Whose wrong passwords count together (login-attempts.ts): as above, but an IPv6 address by its /48. A line at home gets 256 or
 * more networks of /64, so five attempts from each would use up what the e-mail has from everywhere and lock its owner out.
 */
export function clientLoginKey(req: Request): string {
  return ipRateLimitKey(clientIp(req), 48);
}

/**
 * Rate-limit bucket of an address (ADR 0005): IPv4 as is; IPv4-mapped/compatible IPv6
 * (`::ffff:1.2.3.4`) as the IPv4 address; any other IPv6 address as its /64 prefix, because an end
 * user usually holds a whole /64 and could otherwise rotate through 2^64 fresh buckets. Anything
 * that is not an address (e.g. `unknown`) is returned unchanged.
 */
export function ipRateLimitKey(ip: string, ipv6Prefix: 48 | 64 = 64): string {
  if (isIPv4(ip)) return ip;
  const address = ip.split('%', 1)[0] ?? ip; // drop an IPv6 zone index (fe80::1%eth0)
  if (!isIPv6(address)) return ip;
  const groups = expandIPv6(address);
  if (!groups) return ip;
  const zeroPrefix = groups.slice(0, 5).every((g) => g === 0);
  const mapped = zeroPrefix && groups[5] === 0xffff;
  const compatible = zeroPrefix && groups[5] === 0 && address.includes('.');
  if (mapped || compatible) {
    const hi = groups[6] ?? 0;
    const lo = groups[7] ?? 0;
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  }
  return `${groups
    .slice(0, ipv6Prefix / 16)
    .map((g) => g.toString(16))
    .join(':')}::/${ipv6Prefix}`;
}

/** Eight 16-bit groups of a valid IPv6 text address (with `::` and a trailing dotted IPv4). */
function expandIPv6(address: string): number[] | null {
  const toGroups = (part: string): number[] => {
    if (part === '') return [];
    const out: number[] = [];
    for (const piece of part.split(':')) {
      if (piece.includes('.')) {
        const octets = piece.split('.').map(Number);
        out.push(
          ((octets[0] ?? 0) << 8) | (octets[1] ?? 0),
          ((octets[2] ?? 0) << 8) | (octets[3] ?? 0),
        );
      } else {
        out.push(parseInt(piece, 16));
      }
    }
    return out;
  };
  const [head = '', tail, ...rest] = address.toLowerCase().split('::');
  if (rest.length > 0) return null;
  const headGroups = toGroups(head);
  const tailGroups = tail === undefined ? [] : toGroups(tail);
  const missing = 8 - headGroups.length - tailGroups.length;
  if (missing < 0 || (tail === undefined && missing !== 0)) return null;
  const groups = [...headGroups, ...Array<number>(missing).fill(0), ...tailGroups];
  return groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}
