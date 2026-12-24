import { definition } from './definition.ts';
import { factory } from './factory.ts';

export { type BridgeOptions, createBridge } from './factory.ts';
export type { DoorMove } from './panels.ts';
export { definition };
export const createModel = factory(definition);
