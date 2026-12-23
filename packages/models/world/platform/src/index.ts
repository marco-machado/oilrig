import { definition } from './definition.ts';
import { factory } from './factory.ts';

export { definition };
export const createModel = factory(definition);
