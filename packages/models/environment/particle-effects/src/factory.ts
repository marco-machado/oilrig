import { bearing, defaults, type Definition, once, type Values } from '@oilrig/model-api';
import { Group, MathUtils, type Node } from 'three/webgpu';
import { cameraPosition, uniform } from 'three/tsl';
import {
  type Exclusion, exclusionUniforms, type RainExclusion, rainLight, type RainInputs, type RainSite, rainSplashes, rainStreaks, rainTravel, rainUniforms,
  rotorSpray, setExclusion, simpleSite, siteUniforms, sprayUniforms, worldSite,
} from './particles.ts';

/** For the effects with streaks, which can be kept out of a cabin. */
export function rainFactory(def: Definition) {
  return function createModel(options: Values = {}) {
    const exclusion = exclusionUniforms();
    return { ...particles(def, options, exclusion), setExclusion: (volume: RainExclusion | null) => setExclusion(exclusion, volume) };
  };
}

/** Below this much rain nothing falls. */
const DRIZZLE = 0.02;
/** Splashes for each drop. */
const SPLASHES = 0.3;

/**
 * Rain over a host's world: streaks that wrap inside a box around the camera and stop at the
 * roofs, and the splashes they leave on the open decks. `inputs` are the host's own uniforms.
 */
export function createRain(drops: number, site: RainSite, inputs: RainInputs) {
  const exclusion = exclusionUniforms();
  const at = worldSite(site, exclusion);
  const motion = rainTravel(inputs);
  const group = new Group();
  group.name = 'rain';
  const meshes = [rainStreaks(inputs, drops, at, motion.travel), rainSplashes(inputs, Math.max(1, Math.round(drops * SPLASHES)), at)];
  group.add(...meshes);
  return {
    group,
    /**
     * The color of all of it: a pixel gains this times the alpha the materials write there. With
     * the two apart, a host can add the rain to its picture after temporal anti-aliasing.
     */
    light: rainLight(inputs),
    materials: meshes.map(mesh => mesh.material),
    update() {
      motion.update();
      group.visible = inputs.rain.value > DRIZZLE;
    },
    /** Keeps a volume dry, such as a cabin. Null when there is none. */
    setExclusion: (volume: RainExclusion | null) => setExclusion(exclusion, volume),
    dispose: once(() => {
      group.removeFromParent();
      release(meshes);
    }),
  };
}

/** Spray under a host's rotors. Its uniforms are in world space and take the host's own light. */
export function createRotorSpray(time: Clock) {
  const spray = makeSpray(time, cameraPosition);
  return { ...spray, dispose: once(() => release([spray.mesh])) };
}

function makeSpray(time: Clock, eye?: Node<'vec3'>) {
  const u = sprayUniforms(time);
  const mesh = rotorSpray(u, eye);
  const { center, strength, light } = u;
  function update() {
    // At no strength it is 700 blended quads shaded to nothing, most of the time: the drone is parked.
    mesh.visible = strength.value > 0;
  }
  update();
  return { mesh, center, strength, light, update };
}

type Particles = ReturnType<typeof rotorSpray>;

function release(meshes: readonly Particles[]) {
  for (const mesh of meshes) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
}

export function particleFactory(def: Definition) {
  return (options: Values = {}) => particles(def, options);
}

interface Effect {
  meshes: Particles[];
  /** Sets the uniforms and what is drawn from the model's parameters. */
  update(p: Values): void;
}
type Clock = RainInputs['time'];

const DROPS = 32000;

/** The streaks, the splashes, or both in one rain. */
function rainfall(time: Clock, drawn: { streaks: boolean; splashes: boolean }, exclusion?: Exclusion): Effect {
  const u = rainUniforms(time);
  const ground = siteUniforms();
  const site = simpleSite(ground, exclusion);
  const motion = drawn.streaks ? rainTravel(u) : null;
  const streaks = motion ? rainStreaks(u, DROPS, site, motion.travel) : null;
  const splashes = drawn.splashes ? rainSplashes(u, DROPS * SPLASHES, site) : null;
  return {
    meshes: [streaks, splashes].filter(mesh => mesh !== null),
    update(p) {
      u.rain.value = Number(p.rain);
      u.nightLights.value = Number(p.night);
      u.lightning.value = Number(p.lightning);
      u.fogColor.value.set(String(p.fogColor));
      ground.surfaceY.value = Number(p.surfaceY);
      ground.roof.value.set(Number(p.coverX), Number(p.coverY), Number(p.coverZ));
      ground.roofHalf.value.set(Number(p.coverWidth) / 2, Number(p.coverDepth) / 2);
      const count = MathUtils.clamp(Math.round(Number(p.drops)), 0, DROPS);
      if (streaks && motion) {
        bearing(u.windDir.value, Number(p.windDirection));
        u.windSpeed.value = Number(p.windSpeed);
        motion.update();
        streaks.visible = u.rain.value > DRIZZLE;
        streaks.geometry.instanceCount = count;
      }
      if (splashes) {
        ground.surfaceHalf.value.set(Number(p.surfaceWidth) / 2, Number(p.surfaceDepth) / 2);
        splashes.visible = u.rain.value > DRIZZLE;
        splashes.geometry.instanceCount = Math.round(count * SPLASHES);
      }
    },
  };
}

function mist(time: Clock): Effect {
  const u = makeSpray(time);
  return {
    meshes: [u.mesh],
    update(p) {
      u.center.value.set(Number(p.sprayX), Number(p.sprayY), Number(p.sprayZ));
      u.strength.value = Number(p.sprayStrength);
      u.light.value.set(String(p.sprayLight));
      u.update();
    },
  };
}

function particles(def: Definition, options: Values, exclusion?: Exclusion) {
  const p = { ...defaults(def.parameters), ...options };
  const time = uniform(0);
  const draws = (id: string) => def.id === 'particle-effects' || def.id === id;
  const drawn = { streaks: draws('rain-streaks'), splashes: draws('rain-splashes') };
  const effects: Effect[] = [];
  if (drawn.streaks || drawn.splashes) effects.push(rainfall(time, drawn, exclusion));
  if (draws('rotor-spray')) effects.push(mist(time));
  const group = new Group();
  group.name = def.id;
  for (const { meshes } of effects) group.add(...meshes);

  let disposed = false;
  function update(dt: number, patch: Values = {}) {
    if (disposed) return;
    Object.assign(p, patch);
    time.value += dt;
    for (const effect of effects) effect.update(p);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (const { meshes } of effects) release(meshes);
  }

  update(0);
  return { group, update, dispose };
}
