import { rotor } from './definition.ts';
import { particleFactory } from './factory.ts';

export { rotor as definition };
export const createModel = particleFactory(rotor);
