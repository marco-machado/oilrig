import { definition } from './definition.ts';
import { factory } from './factory.ts';

export { definition };
export { createPlatform, type PlatformInputs } from './factory.ts';
export const createModel = factory(definition);
