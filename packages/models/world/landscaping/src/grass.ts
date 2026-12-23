import type { Values } from '@oilrig/model-api';
import { grassDefinition as definition } from './definition.ts';
import { createPlanting } from './index.ts';

export { definition };
export function createModel(options: Values = {}) {
  return createPlanting(definition, options);
}
