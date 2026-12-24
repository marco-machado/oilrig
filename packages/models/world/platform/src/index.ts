import { definition } from './definition.ts';
import { factory } from './factory.ts';

export { definition };
export { createPlatform, type PlatformInputs, type PlatformOptions } from './factory.ts';
export const createModel = factory(definition);
