import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('floor');
export const createModel = factory(definition, 'floor');
