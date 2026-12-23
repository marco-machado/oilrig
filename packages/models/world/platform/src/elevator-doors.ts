import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('elevator-doors');
export const createModel = factory(definition, 'elevator-doors');
