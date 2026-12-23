import type { Values } from '@oilrig/model-api';
import { equipmentDefinition } from './definition.ts';
import { createEquipment } from './index.ts';

export const definition = equipmentDefinition('mooring-line');
export function createModel(options: Values = {}) {
  return createEquipment(definition, options);
}
