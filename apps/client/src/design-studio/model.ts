import type { PerspectiveCamera, Vector3 } from 'three';
import type { Model } from '../model.ts';
import type { AgentMotion } from './agents/model.ts';
import type { Parameters, Values } from './parameters.ts';

/** Preview state. Each Studio adapter translates this into its model's own inputs. */
export interface StudioInputs {
  rotorRpm: number;
  params: Readonly<Values>;
  motion: Readonly<AgentMotion>;
  exposure: number;
  night: boolean;
}

export interface StudioModel extends Model<StudioInputs> {
  readonly parameters: Parameters;
  /** Original self-contained file for lossless re-export of imported assets. */
  readonly glb?: ArrayBuffer;
  dispose?(): void;
  /** Position the camera and return an orbit target, or null for a fixed eye. */
  frame(view: string, camera: PerspectiveCamera): Vector3 | null;
  reference?(view: string): { src: string; title: string };
  inspect?: object;
}
