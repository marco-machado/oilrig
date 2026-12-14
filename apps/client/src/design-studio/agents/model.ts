import type { Model } from '../../model.ts';

/** Absolute times in seconds let a host seek to any pose, including while paused. */
export interface AgentMotion {
  time: number;
  /** Blend from idle (0) to full movement (1). */
  movement: number;
  /** Accumulated moving time, weighted by the blend, for continuous wheel rotation. */
  travelTime: number;
}

export type AgentModel = Required<Pick<Model<AgentMotion>, 'group' | 'update'>>;
