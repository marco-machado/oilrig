import { animateCharacter, type Values } from '@oilrig/model-api';
import { createSkipper } from './body.ts';

export { createSkipper };
export { definition } from './definition.ts';

export function createModel(options: Values = {}) {
  return animateCharacter(createSkipper(), options);
}
