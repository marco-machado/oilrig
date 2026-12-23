import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('roof');
export const createModel = factory(definition, 'roof');
