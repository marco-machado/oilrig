import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export type { DoorMove } from './panels.ts';
export const definition = partDefinition('sliding-door');
export const createModel = factory(definition, 'sliding-door');
