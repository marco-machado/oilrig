import { defaults, type Values } from '@oilrig/model-api';
import { Group, MathUtils, type Vector3 } from 'three/webgpu';
import { definition } from './definition.ts';
import { closedSky, OceanSky, skyGain } from './sky.ts';

export { definition };
export const parameters = definition.parameters;

// Compass bearings are clockwise from north (−Z), elevations above the horizon.
function direction(out: Vector3, azimuth: number, elevation: number) {
  const a = MathUtils.degToRad(azimuth);
  const h = MathUtils.degToRad(elevation);
  out.set(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h));
}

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
    const cover = Number(values.cloudCover);
    const thickness = 0.35 + 0.65 * Number(values.cloudDensity);
    const haze = Number(values.haze);
    sky.cloudCoverage.value = cover;
    sky.cloudDensity.value = thickness;
    sky.storm.value = Number(values.storm);
    sky.dim.value = (1 - 0.72 * cover * cover * thickness) * (1 - 0.5 * sky.storm.value);
    sky.haze.value = haze;
    sky.turbidity.value = 2.2 + 5 * haze;
    sky.gain.value = skyGain(sun.y, (1 - closedSky(cover, thickness)) * (1 - MathUtils.smoothstep(haze, 0.05, 0.6)));
    const wind = MathUtils.degToRad(Number(values.windDirection));
    sky.windDir.value.set(Math.sin(wind), -Math.cos(wind));
    // Wind aloft is about twice the surface speed for the 1.5 km cloud layer.
    const drift = (2 * Number(values.windSpeed) / 1500) * sky.cloudScale.value / (1 - 0.9 * sky.cloudElevation.value);
    sky.cloudTime.value += dt * (0.05 + drift / sky.cloudSpeed.value);
    sky.time.value += dt;
    sky.lightning.value = Number(values.lightning);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    sky.removeFromParent();
    sky.geometry.dispose();
    sky.material.dispose();
  }

  update(0);
  return { group, sky, update, dispose };
}
