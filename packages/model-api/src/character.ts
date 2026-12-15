import type { Definition, Values } from './index.ts';
import type { Model } from './model.ts';

/** Absolute times in seconds let a host seek to any pose, including while paused. */
export interface CharacterMotion {
  time: number;
  /** Blend from idle (0) to full movement (1). */
  movement: number;
  /** Accumulated moving time, weighted by the blend, for continuous wheel rotation. */
  travelTime: number;
}

export type CharacterModel = Required<Pick<Model<CharacterMotion>, 'group' | 'update'>>;

export function characterDefinition(id: string): Definition {
  return {
    id, version: '0.1.0',
    parameters: {
      movement: { type: 'range', label: 'Movement', min: 0, max: 1, step: 0.01, initial: 0 },
      rate: { type: 'range', label: 'Speed', min: 0.1, max: 2, step: 0.1, initial: 1, unit: '×' },
    },
  };
}

/** Adapt a seekable body to a standalone player with an instance-local clock. */
export function animateCharacter(character: CharacterModel, options: Values) {
  const values = { movement: 0, rate: 1, ...options };
  const motion = { time: 0, movement: 0, travelTime: 0 };
  function update(dt: number, patch: Values = {}) {
    Object.assign(values, patch);
    const elapsed = dt * Number(values.rate);
    motion.movement = Number(values.movement);
    motion.time += elapsed;
    motion.travelTime += motion.movement * elapsed;
    character.update(elapsed, motion);
  }
  update(0);
  return { group: character.group, update };
}
