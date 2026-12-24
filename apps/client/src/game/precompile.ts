import { type Light, type Object3D, Vector2, Vector3 } from 'three/webgpu';
import type ClusteredLightsNode from 'three/addons/tsl/lighting/ClusteredLightsNode.js';
import { celestialAt, elevatorPose } from '@oilrig/shared';
import type { createPipeline } from '../render/pipeline.ts';
import { U } from '../state.ts';
import type { Game } from './game.ts';

/**
 * Compiles the pipelines of the first frames behind the loading screen, in the background and
 * in parallel. Built by the first frames instead, one at a time on the GPU's main thread, they
 * froze a cold start (shaders new to the GPU) for ~20 s. Needs three r187: r186 compiles one
 * object at a time and its post-processing pass rebuilds everything anyway.
 * See docs/startup-shader-compile.md.
 */
export async function precompile(g: Game, pipeline: ReturnType<typeof createPipeline>) {
  const { atmosphere, avatars, camera, dbg, interior, lights, off, renderer, scene } = g.stage;
  const now = Date.now();
  const gms = g.gameNow(now, 0);
  const celestial = celestialAt(gms);
  const weather = { ...g.localWeather.sample(gms, now), ...dbg.weather };
  // The environment map, sun and lamps as the first frame will have them.
  atmosphere.update(0, camera.position, celestial, weather);
  g.updatePlatform(elevatorPose(g.liftState, now));
  lights.update(0);
  // Everything, not only what the boot camera sees: the drone, for one, starts hidden.
  const saved: Array<[Object3D, boolean, boolean]> = [];
  const avatar = avatars.prepareBody();
  scene.traverse((o) => {
    saved.push([o, o.frustumCulled, o.visible]);
    o.frustumCulled = false;
    if (!(o as Light).isLight) o.visible = true;
  });
  try {
    // The clustered lights' grid, at the size the game renders at, before anything is compiled.
    // three makes it for the first target that is rendered to, here the probes' 96×128 bake, and
    // making it larger for the first real frame changes the cache key of every lit shader: that
    // frame then built 138 shaders and 157 pipelines again, a sixth of a second on a warm start.
    const size = renderer.getDrawingBufferSize(new Vector2());
    (renderer.lighting.getNode(scene) as ClusteredLightsNode).setSize(size.x, size.y);
    if (!off.has('probes')) {
      await interior.compileAsync();
      // Once baked, the grid takes part in every lit shader: bake its first probe now, so the
      // scene compiles against the grid the first frame sees.
      interior.update(new Vector3(...celestial.sunDirection), weather.cloudCover, U.nightLights.value, atmosphere.sun.shadow.intensity);
    }
    // Compile the crew's skinned material after the environment bake, before the first join.
    avatar.mesh.frustumCulled = false;
    scene.add(avatar.root);
    await pipeline.scenePass.compileAsync(renderer);
  } finally {
    avatar.root.removeFromParent();
    avatar.mesh.frustumCulled = true;
    for (const [o, culled, visible] of saved) {
      o.frustumCulled = culled;
      o.visible = visible;
    }
  }
}
