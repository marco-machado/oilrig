import { definition } from './definition.ts';
import { rainFactory } from './factory.ts';

export { createRain, createRotorSpray } from './factory.ts';
export { type RainExclusion, type RainInputs, type RainSite, rainUniforms } from './particles.ts';

export { definition };
export const parameters = definition.parameters;
export const createModel = rainFactory(definition);
