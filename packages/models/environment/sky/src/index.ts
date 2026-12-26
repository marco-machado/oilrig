import { bearing, defaults, direction, type Values } from '@oilrig/model-api';
import { Group, MathUtils } from 'three/webgpu';
import { definition } from './definition.ts';
import { OceanSky } from './sky.ts';

export { definition };
export { closedSky, OceanSky, skyGain, skyRadiance, twilightLevel, type SkyDetail, type SkyInputs, type SkyParams, type SkyWeather } from './sky.ts';
export const parameters = definition.parameters;

export function createModel(options: Values = {}) {
  const values = { ...defaults(parameters), ...options };
  const group = new Group();
  group.name = definition.id;
  let disposed = false;
  const sky = new OceanSky();
  sky.name = 'sky';
  sky.scale.setScalar(50);
  group.add(sky);
  // The host may use a different camera for environment captures.
  sky.onBeforeRender = (_renderer, _scene, camera) => {
    group.worldToLocal(camera.getWorldPosition(sky.position));
    sky.updateMatrixWorld();
  };

  function update(dt: number, patch: Values = {}) {
    if (disposed) return;
    Object.assign(values, patch);
    const sun = sky.sunPosition.value;
    const moon = sky.moonPosition.value;
    direction(sun, Number(values.sunAzimuth), Number(values.sunElevation));
    direction(moon, Number(values.moonAzimuth), Number(values.moonElevation));
    // The terminator and the intensity of moonlight follow the same sun/moon angle.
    sky.moonIllumination.value = (1 - moon.dot(sun)) * 0.5;
    const rotation = MathUtils.degToRad(Number(values.starRotation));
    sky.starEx.value.set(Math.cos(rotation), 0, Math.sin(rotation));
    sky.starEy.value.set(0, 1, 0);
    sky.starPole.value.set(-Math.sin(rotation), 0, Math.cos(rotation));
    bearing(sky.windDir.value, Number(values.windDirection));
    sky.setWeather(dt, sun, {
      cloudCover: Number(values.cloudCover), cloudDensity: Number(values.cloudDensity),
      storm: Number(values.storm), haze: Number(values.haze), windSpeed: Number(values.windSpeed),
    });
    sky.lightning.value = Number(values.lightning);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    sky.dispose();
  }

  update(0);
  return { group, sky, update, dispose };
}
