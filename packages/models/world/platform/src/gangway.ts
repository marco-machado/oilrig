import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export const definition = partDefinition('gangway');
export const createModel = factory(definition, 'gangway');
