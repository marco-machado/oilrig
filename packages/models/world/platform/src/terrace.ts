import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('terrace');
export const createModel = factory(definition, 'terrace');
