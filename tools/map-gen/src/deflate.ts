/**
 * Tiny deterministic zlib (RFC 1950) / deflate (RFC 1951) encoder: one fixed-Huffman block with
 * greedy LZ77 over hash chains.
 *
 * Why not `node:zlib` deflateSync: the generated map is committed and CI regenerates it and fails
 * on a diff (M2.md §4.5). Node's bundled zlib (Chromium fork) picks its match-finding hash by CPU
 * features, so its compressed bytes are not guaranteed identical across machines/Node versions.
 * This encoder depends only on integer arithmetic, so the same input gives the same bytes
 * everywhere. Any standard inflater (Tiled, node:zlib inflateSync, browsers) decodes it.
 */

const WINDOW_SIZE = 32_768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MAX_CHAIN = 128;
const HASH_BITS = 15;

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];

class BitWriter {
  private buffer = new Uint8Array(1024);
  private length = 0;
  private bitBuffer = 0;
  private bitCount = 0;

  private push(byte: number): void {
    if (this.length === this.buffer.length) {
      const grown = new Uint8Array(this.buffer.length * 2);
      grown.set(this.buffer);
      this.buffer = grown;
    }
    this.buffer[this.length++] = byte;
  }

  /** Writes `count` bits of `value`, least significant bit first (deflate bit order). */
  bits(value: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.bitBuffer |= ((value >>> i) & 1) << this.bitCount;
      this.bitCount++;
      if (this.bitCount === 8) {
        this.push(this.bitBuffer);
        this.bitBuffer = 0;
        this.bitCount = 0;
      }
    }
  }

  /** Writes a Huffman code most significant bit first. */
  code(code: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.bits((code >>> i) & 1, 1);
  }

  /** Pads to a byte boundary, then appends whole bytes. */
  bytes(...values: number[]): void {
    if (this.bitCount > 0) this.bits(0, 8 - this.bitCount);
    for (const value of values) this.push(value & 0xff);
  }

  finish(): Uint8Array {
    if (this.bitCount > 0) this.bits(0, 8 - this.bitCount);
    return this.buffer.slice(0, this.length);
  }
}

function writeLiteralLength(out: BitWriter, symbol: number): void {
  if (symbol < 144) out.code(0x30 + symbol, 8);
  else if (symbol < 256) out.code(0x190 + symbol - 144, 9);
  else if (symbol < 280) out.code(symbol - 256, 7);
  else out.code(0xc0 + symbol - 280, 8);
}

function writeMatch(out: BitWriter, length: number, distance: number): void {
  let li = LENGTH_BASE.length - 1;
  while ((LENGTH_BASE[li] as number) > length) li--;
  writeLiteralLength(out, 257 + li);
  out.bits(length - (LENGTH_BASE[li] as number), LENGTH_EXTRA[li] as number);
  let di = DIST_BASE.length - 1;
  while ((DIST_BASE[di] as number) > distance) di--;
  out.code(di, 5);
  out.bits(distance - (DIST_BASE[di] as number), DIST_EXTRA[di] as number);
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + (data[i] as number)) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** Raw deflate stream (RFC 1951) of `data`. */
function deflateInto(out: BitWriter, data: Uint8Array): void {
  out.bits(1, 1); // BFINAL
  out.bits(1, 2); // BTYPE = 01, fixed Huffman codes
  const n = data.length;
  const head = new Int32Array(1 << HASH_BITS).fill(-1);
  const prev = new Int32Array(n);
  const hashAt = (i: number) =>
    Math.imul(
      ((data[i] as number) << 16) | ((data[i + 1] as number) << 8) | (data[i + 2] as number),
      0x9e3779b1,
    ) >>>
    (32 - HASH_BITS);
  const insert = (i: number) => {
    if (i + MIN_MATCH > n) return;
    const h = hashAt(i);
    prev[i] = head[h] as number;
    head[h] = i;
  };

  let i = 0;
  while (i < n) {
    let bestLength = 0;
    let bestDistance = 0;
    if (i + MIN_MATCH <= n) {
      const maxLength = Math.min(MAX_MATCH, n - i);
      let candidate = head[hashAt(i)] as number;
      let chain = 0;
      while (candidate >= 0 && i - candidate <= WINDOW_SIZE && chain < MAX_CHAIN) {
        let length = 0;
        while (length < maxLength && data[candidate + length] === data[i + length]) length++;
        if (length > bestLength) {
          bestLength = length;
          bestDistance = i - candidate;
          if (length === maxLength) break;
        }
        candidate = prev[candidate] as number;
        chain++;
      }
    }
    if (bestLength >= MIN_MATCH) {
      writeMatch(out, bestLength, bestDistance);
      for (let k = 0; k < bestLength; k++) insert(i + k);
      i += bestLength;
    } else {
      writeLiteralLength(out, data[i] as number);
      insert(i);
      i++;
    }
  }
  writeLiteralLength(out, 256); // end of block
}

/** zlib stream (RFC 1950: header, deflate data, Adler-32) of `data`. Deterministic. */
export function zlibDeflate(data: Uint8Array): Uint8Array {
  const out = new BitWriter();
  out.bytes(0x78, 0x01); // CMF: deflate, 32 KiB window; FLG: fastest, (CMF*256+FLG) % 31 == 0
  deflateInto(out, data);
  const checksum = adler32(data);
  out.bytes(checksum >>> 24, checksum >>> 16, checksum >>> 8, checksum);
  return out.finish();
}
