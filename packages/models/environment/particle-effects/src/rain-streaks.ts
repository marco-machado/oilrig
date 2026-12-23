import { streaks } from './definition.ts';
import { particleFactory } from './factory.ts';

export { streaks as definition };
export const createModel = particleFactory(streaks);
