import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('safety-net');
export const createModel = factory(definition, 'safety-net');
