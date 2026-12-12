import type { PerspectiveCamera, Vector3 } from 'three';
import type { Model } from '../model.ts';
import type { AgentMotion } from './agents/model.ts';

/** Preview state. Each Studio adapter translates this into its model's own inputs. */
export interface StudioInputs {
  /** Fraction of nominal rotor speed. */
  rotorSpeed: number;
  tilt: 'hover' | 'forward';
  design: 'original' | 'pearl';
  motion: Readonly<AgentMotion>;
  exposure: number;
  night: boolean;
}

export interface StudioModel extends Model<StudioInputs> {
  readonly controls?: {
    rotors?: boolean;
    tilt?: boolean;
    cabin?: boolean;
    motion?: boolean;
  };
  /** Position the camera and return an orbit target, or null for a fixed eye. */
  frame(view: string, camera: PerspectiveCamera): Vector3 | null;
  reference?(view: string): { src: string; title: string };
  inspect?: object;
}
