import { partDefinition } from './definition.ts';
import { factory } from './factory.ts';

export { createSlidingDoors, type DoorFinishes, type DoorMove, type DoorPanel } from './panels.ts';
export type { Door } from './shell.ts';
export const definition = partDefinition('sliding-door');
export const createModel = factory(definition, 'sliding-door');
