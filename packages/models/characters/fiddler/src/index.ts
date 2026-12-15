import { animateCharacter, type Values } from '@oilrig/model-api';
import { createFiddler } from './body.ts';

export { createFiddler };
export { definition } from './definition.ts';

export function createModel(options: Values = {}) {
  return animateCharacter(createFiddler(), options);
}
