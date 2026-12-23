import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('truss');
export const createModel = factory(definition, 'truss');
