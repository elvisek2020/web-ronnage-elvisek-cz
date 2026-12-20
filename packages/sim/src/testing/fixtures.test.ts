import { parseContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createTestContent } from './index';

describe('createTestContent', () => {
  it('is a valid content bundle', () => {
    expect(() => parseContentBundle(createTestContent())).not.toThrow();
  });
});
