/**
 * M4.19 (docs/milestones/M4.19.md §3, threat model): the server is a member of the network of the service
 * `bots`, so its game port would answer there too, past nginx: without the limit of joins and with an
 * `X-Real-IP` the caller makes up. A connection that came in on the address of the internal listener is
 * therefore closed before a byte of it is read. The bots play through nginx like everybody else.
 */
import { BlockList, isIP, type Server, type Socket } from 'node:net';

/** Loopback and „every address“ (development without containers): there the two ports share one address. */
const SHARED = new BlockList();
SHARED.addSubnet('127.0.0.0', 8, 'ipv4');
SHARED.addAddress('0.0.0.0', 'ipv4');
SHARED.addAddress('::1', 'ipv6');
SHARED.addAddress('::', 'ipv6');

/** `::ffff:172.20.0.3` (a dual-stack listener) is the IPv4 address. */
const plain = (address: string): string => address.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');

/** Whether the internal listener has an address of its own, so that the game port may refuse it. */
export function isOwnAddress(address: string): boolean {
  const ip = plain(address);
  const version = isIP(ip);
  return version !== 0 && !SHARED.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}

/** Closes every connection of `game` whose local address is `address`. */
export function refuseOnAddress(game: Pick<Server, 'prependListener'>, address: string): void {
  const refused = plain(address);
  game.prependListener('connection', (socket: Socket) => {
    if (plain(socket.localAddress ?? '') === refused) socket.destroy();
  });
}
