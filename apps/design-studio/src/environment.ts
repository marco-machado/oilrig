import { Box3, Color, Vector3 } from 'three/webgpu';
import { createModel as createParticleEffects } from '@oilrig/particle-effects';
import { fitBox, shortEdgeLens } from './framing.ts';
import type { StudioModel } from './model.ts';

/** The ring of spray at its default place, where the puffs are thick enough to see. */
const spray = new Box3(new Vector3(-13, 0, -13), new Vector3(13, 3, 13));

/** Where a person stands and looks. The rain falls around any camera, so two views turn away from the spray. */
const standing: Record<string, { eye: Vector3; target: Vector3 }> = {
  effects: { eye: new Vector3(0, 2.4, 19), target: new Vector3(0, 1.6, 0) },
  rain: { eye: new Vector3(14, 1.7, 14), target: new Vector3(20, 2.6, 20) },
  splashes: { eye: new Vector3(14, 1.2, 14), target: new Vector3(15.6, 0, 15.6) },
};

/** Unlit, the effects would glow white in dim lighting: they take the color of its key light, and less of it. */
const dim = (color: unknown) => `#${new Color(String(color)).multiply(new Color(0xaccbff)).multiplyScalar(0.6).getHexString()}`;

export function createParticleEffectsModel(): StudioModel {
  const particles = createParticleEffects();
  return {
    group: particles.group,
    dispose: particles.dispose,
    stageScale: 2,
    floor: 0x2a3033,
    shaderOnly: true,
    inspect: { particles },
    frame(view, camera) {
      if (view === 'spray') return fitBox(spray, new Vector3(0, 0.35, 1).normalize(), camera, 20);
      const { eye, target } = standing[view];
      shortEdgeLens(camera, 25);
      camera.position.copy(eye);
      camera.lookAt(target);
      return target.clone();
    },
    update: (dt, { params, night }) => particles.update(dt, night
      ? { ...params, night: 1, fogColor: dim(params.fogColor), sprayLight: dim(params.sprayLight) }
      : { ...params }),
  };
}
