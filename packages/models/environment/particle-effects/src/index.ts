import { definition } from './definition.ts';
import { rainFactory } from './factory.ts';

export { createRain, createRotorSpray } from './factory.ts';
export type { RainExclusion, RainInputs, RainSite } from './particles.ts';

export { definition };
export const parameters = definition.parameters;
export const createModel = rainFactory(definition);
