import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('jacket');
export const createModel = factory(definition, 'jacket');
