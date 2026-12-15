import { animateCharacter, type Values } from '@oilrig/model-api';
import { createHeron } from './body.ts';

export { createHeron };
export { definition } from './definition.ts';

export function createModel(options: Values = {}) {
  return animateCharacter(createHeron(), options);
}
