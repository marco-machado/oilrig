import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('railings');
export const createModel = factory(definition, 'railings');
