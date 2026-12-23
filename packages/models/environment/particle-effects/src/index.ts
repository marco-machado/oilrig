import { definition } from './definition.ts';
import { rainFactory } from './factory.ts';

export type { RainExclusion } from './factory.ts';

export { definition };
export const parameters = definition.parameters;
export const createModel = rainFactory(definition);
