import type { PerspectiveCamera, Vector3 } from 'three';
import type { CharacterMotion, Model, Values } from '@oilrig/model-api';

/** Preview state. Each Studio adapter translates this into its model's own inputs. */
export interface StudioInputs {
  rotorRpm: number;
  params: Readonly<Values>;
  motion: Readonly<CharacterMotion>;
  exposure: number;
  night: boolean;
}

export interface StudioModel extends Model<StudioInputs> {
  /** Scale from reference metres when the visual scales inside a placement group. */
  layoutScale?(values: Values): number;
  /** Size of the stage relative to one for an aircraft: its floor, fog, shadows and near plane. 1 by default. */
  readonly stageScale?: number;
  /** The floor's color in bright light, for a model too pale to show on the usual one. */
  readonly floor?: number;
  /** Drawn by its shaders alone: there is no mesh to save as a GLB. */
  readonly shaderOnly?: boolean;
  /** Original self-contained file for lossless re-export of imported assets. */
  readonly glb?: ArrayBuffer;
  /** Position the camera and return an orbit target, or null for a fixed eye. From straight above, turn it as well. */
  frame(view: string, camera: PerspectiveCamera): Vector3 | null;
  reference?(view: string): { src: string; title: string };
  inspect?: object;
}
