import type { Values } from '@oilrig/model-api';
import { fixtureDefinition } from './definition.ts';
import { createFixture } from './index.ts';

export const definition = fixtureDefinition('helipad-edge-light');
export function createModel(options: Values = {}) {
  return createFixture(definition, options);
}
