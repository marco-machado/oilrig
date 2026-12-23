import type { Values } from '@oilrig/model-api';
import { firepitDefinition as definition } from './definition.ts';
import { createFurniture } from './index.ts';

export { definition };
export function createModel(options: Values = {}) {
  return createFurniture(definition, options);
}
