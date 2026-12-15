import { animateCharacter, type Values } from '@oilrig/model-api';
import { createMedusa } from './body.ts';

export { createMedusa };
export { definition } from './definition.ts';

export function createModel(options: Values = {}) {
  return animateCharacter(createMedusa(), options);
}
