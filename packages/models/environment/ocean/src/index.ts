import { defaults, type ModelContext, type Values } from '@oilrig/model-api';
import { Group, MathUtils, type WebGPURenderer } from 'three/webgpu';
import { definition, quality } from './definition.ts';
import type { Cascade } from './simulation.ts';
import { Ocean, type Piercing } from './ocean.ts';

export { definition, type Cascade, type Piercing };
export const parameters = definition.parameters;

export function createModel(options: Values = {}, context?: ModelContext) {
  if (!context?.renderer) throw new Error('Ocean requires an initialized WebGPU renderer.');
  return createOcean(context.renderer, options);
}

/** Optional pile locations add foam rings without requiring a platform model. */
export function createOcean(renderer: WebGPURenderer, options: Values = {}, piercings: readonly Piercing[] = []) {
  if (!renderer.initialized || !(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    throw new Error('Ocean requires an initialized WebGPU renderer.');
  }
  const values = { ...defaults(parameters), ...options };
  const group = new Group();
  group.name = definition.id;
  let time = 0;
  let resolution: string;
  let ocean: Ocean | undefined;
  let disposed = false;
  function update(dt: number, patch: Values = {}) {
    if (disposed) return;
    const key = Object.hasOwn(patch, 'quality') ? patch.quality : values.quality;
    if (!ocean || resolution !== key) {
      if (typeof key !== 'string' || !Object.hasOwn(quality, key)) throw new Error('Unsupported ocean resolution.');
      const next = new Ocean(renderer, quality[key as keyof typeof quality], piercings);
      ocean?.dispose();
      ocean = next;
      resolution = key;
      group.add(ocean.mesh);
    }
    Object.assign(values, patch);
    time += dt;
    const u = ocean.uniforms;
    u.time.value = time;
    u.windSpeed.value = Number(values.windSpeed);
    u.rain.value = Number(values.rain);
    u.washSea.value = Number(values.wash);
    u.washCenter.value.set(Number(values.washX), Number(values.washZ));
    u.fogColor.value.set(String(values.fogColor));
    u.sunColor.value.set(String(values.sunColor));
    u.sunIntensity.value = Number(values.sunIntensity);
    const a = MathUtils.degToRad(Number(values.sunAzimuth));
    const h = MathUtils.degToRad(Number(values.sunElevation));
    u.sunDir.value.set(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h));
    ocean.sim.setWind(u.windSpeed.value, Number(values.windDirection));
    ocean.sim.update(time, dt);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    ocean?.dispose();
    ocean = undefined;
  }

  try {
    update(0);
    return {
      group, update, dispose,
      /** Borrowed textures for wave sampling. Read again after changing quality. */
      get cascades(): readonly Cascade[] { return ocean?.sim.cascades ?? []; },
      /** Use for the main sky pass only. Height is relative to the local waterline in meters. */
      coversBelow(height: number) { return ocean?.coversBelow(height) ?? -2; },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
