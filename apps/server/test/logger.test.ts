/**
 * `loggableError` (P1): database query errors are logged without their SQL parameters (bug report
 * descriptions, e-mails, hashes); ordinary errors pass through unchanged.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger, loggableError } from '../src/logger';

describe('loggableError', () => {
  it('reduces a Drizzle query error to name, SQLSTATE and the driver message', () => {
    const cause = Object.assign(new Error('invalid byte sequence for encoding "UTF8": 0x00'), {
      code: '22021',
      detail: 'secret detail',
    });
    const error = Object.assign(
      new Error('Failed query: insert into "bug_report" ... params: acc-1,Popis hráče'),
      {
        name: 'DrizzleQueryError',
        query: 'insert into "bug_report" ...',
        params: ['acc-1', 'Popis hráče'],
        cause,
      },
    );
    const logged = loggableError(error);
    expect(logged).toEqual({
      type: 'DrizzleQueryError',
      code: '22021',
      message: 'invalid byte sequence for encoding "UTF8": 0x00',
    });
    expect(JSON.stringify(logged)).not.toContain('Popis');
    expect(JSON.stringify(logged)).not.toContain('secret detail');
  });

  it('passes other values through', () => {
    const plain = new Error('boom');
    expect(loggableError(plain)).toBe(plain);
    expect(loggableError('text')).toBe('text');
    expect(loggableError(null)).toBeNull();
  });
});

describe('createLogger', () => {
  const ADDRESS = 'hrac@example.test';
  const queryError = () =>
    Object.assign(new Error(`Failed query: select 1 params: ${ADDRESS}`), {
      name: 'DrizzleQueryError',
      query: 'select 1',
      params: [ADDRESS],
      cause: Object.assign(new Error('timeout'), { code: '57014' }),
    });

  afterEach(() => vi.restoreAllMocks());

  /** The line as it leaves the process: pino writes to the descriptor of stdout. */
  async function lineOf(err: unknown): Promise<{ text: string; err: unknown }> {
    const { pino } = await import('pino');
    let text = '';
    const log = createLogger({ LOG_LEVEL: 'info', NODE_ENV: 'production' });
    const stream = (log as unknown as Record<symbol, { write: (line: string) => void }>)[
      pino.symbols.streamSym as symbol
    ]!;
    vi.spyOn(stream, 'write').mockImplementation((line: string) => void (text += line));
    // The way a new call forgets it, in a child logger like the one of a room.
    log.child({ room: 'x' }).error({ err }, 'failed');
    return { text, err: (JSON.parse(text) as { err: unknown }).err };
  }

  it('writes no parameter of a query although the call forgot loggableError', async () => {
    const line = await lineOf(queryError());
    expect(line.text).not.toContain(ADDRESS);
    expect(line.err).toEqual({ type: 'DrizzleQueryError', code: '57014', message: 'timeout' });
  });

  it('nor when the error of the query is the cause of another one', async () => {
    const line = await lineOf(new Error('save failed', { cause: queryError() }));
    expect(line.text).not.toContain(ADDRESS);
    expect(line.err).toMatchObject({
      type: 'Error',
      message: 'save failed',
      stack: expect.stringContaining('logger.test.ts') as unknown,
      cause: { type: 'DrizzleQueryError', message: 'timeout' },
    });
  });

  it('keeps an ordinary error whole, with its causes', async () => {
    const line = await lineOf(new TypeError('boom', { cause: new Error('why') }));
    expect(line.err).toMatchObject({
      type: 'TypeError',
      message: 'boom: why',
      stack: expect.stringContaining('logger.test.ts') as unknown,
    });
    expect((await lineOf('text')).err).toBe('text');
  });
});
