import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('stairs');
export const createModel = factory(definition, 'stairs');
