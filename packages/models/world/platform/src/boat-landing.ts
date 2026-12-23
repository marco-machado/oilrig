import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('boat-landing');
export const createModel = factory(definition, 'boat-landing');
