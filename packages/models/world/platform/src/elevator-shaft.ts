import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('elevator-shaft');
export const createModel = factory(definition, 'elevator-shaft');
