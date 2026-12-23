import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('elevator-car');
export const createModel = factory(definition, 'elevator-car');
