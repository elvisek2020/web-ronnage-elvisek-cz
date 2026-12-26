import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { floodStartsOf } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { FLOOD_STARTS } from './flood-starts';

it('the generator floods from the same places as the checks of the content (R2.4)', async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  expect(FLOOD_STARTS).toEqual(floodStartsOf(result.bundle.zones['zone.greenhollow']!));
});
