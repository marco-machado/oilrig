import { streaks } from './definition.ts';
import { rainFactory } from './factory.ts';

export type { RainExclusion } from './factory.ts';

export { streaks as definition };
export const createModel = rainFactory(streaks);
