import { animateCharacter, type Values } from '@oilrig/model-api';
import { createCourier } from './body.ts';

export { createCourier };
export { definition } from './definition.ts';

export function createModel(options: Values = {}) {
  return animateCharacter(createCourier(), options);
}
