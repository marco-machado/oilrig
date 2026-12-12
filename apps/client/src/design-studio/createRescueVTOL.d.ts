import type { Group, Vector3 } from 'three';

export function createRescueVTOL(options?: { length?: number }): {
  group: Group;
  update(deltaSeconds: number, controls?: { rotorRpm?: number; nacelleTiltRad?: number }): void;
  validate(): { dimensions: Vector3; minY: number; isGrounded: boolean; nacelleCount: number; meshCount: number };
};
