import { splashes } from './definition.ts';
import { particleFactory } from './factory.ts';

export { splashes as definition };
export const createModel = particleFactory(splashes);
