// The two big files only get shorter (M4.20, docs/milestones/M4.20.md §4).
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { LINE_RATCHET } from './index.js';

const rootDir = new URL('../../', import.meta.url).pathname;
/** Lines a file may be under its number before the number has to follow. */
const SLACK = 20;

describe.each(Object.entries(LINE_RATCHET))('ratchet of %s', (file, max) => {
  const source = readFileSync(`${rootDir}${file}`, 'utf8');
  const count = source.split('\n').length - 1;

  it('the rule is on and an extra line breaks it', async () => {
    const config = await new ESLint({ cwd: rootDir }).calculateConfigForFile(file);
    expect(config.rules['max-lines']).toEqual([2, expect.objectContaining({ max })]);
    expect(count, `${file} grew: use a hook of the host instead`).toBeLessThanOrEqual(max);
  });

  it('the number follows a file that got shorter', () => {
    expect(max - count, `lower LINE_RATCHET of ${file} to ${count}`).toBeLessThanOrEqual(SLACK);
  });

  it('no comment switches the rule off', () => {
    expect(source).not.toMatch(
      /eslint-disable(?!-next-line|-line)[^\n]*max-lines|eslint-disable\s*\*\//,
    );
  });
});
