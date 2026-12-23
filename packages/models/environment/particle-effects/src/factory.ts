import { defaults, type Definition, type Values } from '@oilrig/model-api';
import { Group, MathUtils, type Matrix4, type Vector3 } from 'three/webgpu';
import { rainSplashes, rainStreaks, rotorSpray, uniforms } from './particles.ts';

/** Transform world positions into the centered frame of the excluded rain volume. */
export interface RainExclusion {
  worldToVolume: Matrix4;
  halfExtents: Vector3;
}

export function rainFactory(def: Definition) {
  return function createModel(options: Values = {}) {
    const { model, u } = particles(def, options);
    function setExclusion(volume: RainExclusion | null) {
      if (volume) {
        const { x, y, z } = volume.halfExtents;
        if (!(x > 0 && y > 0 && z > 0)) throw new Error('Rain exclusion needs positive half extents.');
        u.worldToVolume.value.copy(volume.worldToVolume);
        u.halfExtents.value.copy(volume.halfExtents);
      }
      u.exclude.value = volume !== null;
    }
    return { ...model, setExclusion };
  };
}

export function particleFactory(def: Definition) {
  return (options: Values = {}) => particles(def, options).model;
}

function particles(def: Definition, options: Values) {
  const p = { ...defaults(def.parameters), ...options };
  const u = uniforms();
  const group = new Group();
  group.name = def.id;
  const all = def.id === 'particle-effects';
  const streaks = all || def.id === 'rain-streaks' ? rainStreaks(u, 32000) : null;
  const splashes = all || def.id === 'rain-splashes' ? rainSplashes(u, 9600) : null;
  const spray = all || def.id === 'rotor-spray' ? rotorSpray(u) : null;
  const meshes = [streaks, splashes, spray].filter(mesh => mesh !== null);
  group.add(...meshes);

  function update(dt: number, patch: Values = {}) {
    if (!meshes.length) return;
    Object.assign(p, patch);
    u.time.value += dt;
    if (streaks || splashes) {
      u.rain.value = Number(p.rain);
      u.nightLights.value = Number(p.night);
      u.lightning.value = Number(p.lightning);
      u.fogColor.value.set(String(p.fogColor));
      u.surfaceY.value = Number(p.surfaceY);
      u.roof.value.set(Number(p.coverX), Number(p.coverY), Number(p.coverZ));
      u.roofHalf.value.set(Number(p.coverWidth) / 2, Number(p.coverDepth) / 2);
      const count = MathUtils.clamp(Math.round(Number(p.drops)), 0, 32000);
      if (streaks) {
        const angle = MathUtils.degToRad(Number(p.windDirection));
        u.windDir.value.set(Math.sin(angle), -Math.cos(angle));
        u.windSpeed.value = Number(p.windSpeed);
        streaks.visible = u.rain.value > 0.02;
        streaks.geometry.setDrawRange(0, count * 6);
      }
      if (splashes) {
        u.surfaceHalf.value.set(Number(p.surfaceWidth) / 2, Number(p.surfaceDepth) / 2);
        splashes.visible = u.rain.value > 0.02;
        splashes.geometry.setDrawRange(0, Math.round(count * 0.3) * 6);
      }
    }
    if (spray) {
      u.center.value.set(Number(p.sprayX), Number(p.sprayY), Number(p.sprayZ));
      u.strength.value = Number(p.sprayStrength);
      u.light.value.set(String(p.sprayLight));
      spray.visible = u.strength.value > 0;
    }
  }

  function dispose() {
    if (!meshes.length) return;
    group.removeFromParent();
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    meshes.length = 0;
  }

  update(0);
  return { model: { group, update, dispose }, u };
}
