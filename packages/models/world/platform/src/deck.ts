import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('deck');
export const createModel = factory(definition, 'deck');
