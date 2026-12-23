import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('facade');
export const createModel = factory(definition, 'facade');
