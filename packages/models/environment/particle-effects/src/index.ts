import { definition } from './definition.ts';
import { particleFactory } from './factory.ts';

export { definition };
export const parameters = definition.parameters;
export const createModel = particleFactory(definition);
