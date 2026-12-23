import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('stair-tower');
export const createModel = factory(definition, 'stair-tower');
