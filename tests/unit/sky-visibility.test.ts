import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { skyKey } from '../../apps/server/src/bake-sky-key.ts';

it('the baked sky light was made from the layout as it is now', () => {
  const baked = JSON.parse(readFileSync('apps/client/public/sky-visibility.json', 'utf8')) as { key: string };
  expect(baked.key, 'The layout has changed. Run: node apps/server/src/bake-sky.ts').toBe(skyKey());
});
