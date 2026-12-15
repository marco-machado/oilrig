import { uniform } from 'three/tsl';
import { Vector3 } from 'three/webgpu';

/** Uniforms belong to the instance, even when two previews share a renderer. */
export function lighting() {
  return {
    time: uniform(0), exposure: uniform(1), nightLights: uniform(0),
    ambient: uniform(new Vector3(1, 1, 1)),
  };
}

export type Lighting = ReturnType<typeof lighting>;
