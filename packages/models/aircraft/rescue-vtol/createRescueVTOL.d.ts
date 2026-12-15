import type { Group, Vector3 } from 'three';

export interface RescueVTOLOptions {
  /** Positive fuselage length in metres. Defaults to 12. */
  length?: number;
}

export interface RescueVTOLControls {
  /** Revolutions per minute. Defaults to 900. Use 0 to park the rotors. */
  rotorRpm?: number;
  /** Radians from vertical toward the nose (−Z). Defaults to 0. */
  nacelleTiltRad?: number;
}

export interface RescueVTOL {
  /** +Y up, −Z forward, wheels resting on y = 0. */
  readonly group: Group;
  readonly hull: import('three').MeshStandardMaterial;
  /** Apply the tilt and advance the rotors. Zero seconds changes tilt only. */
  update(deltaSeconds: number, controls?: Readonly<RescueVTOLControls>): void;
  /** Measure the current model in its parent's coordinate system. */
  validate(): { dimensions: Vector3; minY: number; isGrounded: boolean; nacelleCount: number; meshCount: number };
}

export function createRescueVTOL(options?: RescueVTOLOptions): RescueVTOL;

import { definition } from './definition.js';
export { definition };
export const parameters: typeof definition.parameters;
type Controls = { color?: string; length?: number; tilt?: number; rotorRpm?: number };
export const settings: Required<Controls>;
export function createModel(options?: Controls): Omit<RescueVTOL, 'update'> & {
  update(dt: number, patch?: Controls): void;
};
