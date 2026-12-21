/**
 * `loggableError` (P1): database query errors are logged without their SQL parameters (bug report
 * descriptions, e-mails, hashes); ordinary errors pass through unchanged.
 */
import { describe, expect, it } from 'vitest';
import { loggableError } from '../src/logger';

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
