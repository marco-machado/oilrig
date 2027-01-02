/* eslint-disable @typescript-eslint/no-explicit-any */
// How much of the sky each part of the rig sees, and what the rest sends back instead. Baked from the
// layout by apps/server/src/bake-sky.ts. Without it every surface gets the whole sky, indoors too.
import { Data3DTexture, LinearFilter, Node, RGBAFormat, type Texture, UnsignedByteType, Vector3 } from 'three/webgpu';
import { clamp, dot, float, mix, normalWorld, pmremTexture, positionWorld, saturate, step, texture3D, vec3 } from 'three/tsl';
import { DIMS } from '@oilrig/shared';
import { U } from '../state.ts';

/** The grid. Keep these three the same as in the bake. */
const MIN = [-36, -2, -26] as const;
const CELLS = [104, 64, 54] as const;
const CELL = [1, 0.5, 1] as const;
const COUNT = CELLS[0] * CELLS[1] * CELLS[2];
/** Half a cell or more off the surface, so that a wall does not read the cells inside it. */
const LIFT = [0.7, 0.4, 0.7] as const;
/** scene.environmentIntensity, which multiplies the sun's bounce too although it is not the sky's. */
const ENVIRONMENT_INTENSITY = 1.25;

export async function loadSkyVisibility() {
  const response = await fetch('/sky-visibility.bin');
  if (!response.ok) throw new Error(`The baked sky light did not load (${response.status}).`);
  return new SkyVisibility(new Uint8Array(await response.arrayBuffer()));
}

export class SkyVisibility {
  private readonly data: Uint8Array;
  /**
   * Three volumes stacked along z: how much sky is seen (the mean, and its direction as the linear
   * terms of a spherical harmonic), then what nearby surfaces send back of the sky's light, and of
   * the sun's. One texture, because a lit shader has room for only 16.
   */
  private readonly volumes: Data3DTexture;

  constructor(data: Uint8Array) {
    if (data.length !== COUNT * 12) throw new Error('The baked sky light does not fit its grid.');
    this.data = data;
    const t = new Data3DTexture(data, CELLS[0], CELLS[1], CELLS[2] * 3);
    t.format = RGBAFormat;
    t.type = UnsignedByteType;
    t.minFilter = t.magFilter = LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    this.volumes = t;
  }

  /** The share of the sky seen from a point, blended between cells. 1 outside the grid. */
  at(p: Vector3) {
    const g = [p.x, p.y, p.z].map((v, i) => (v - MIN[i]) / CELL[i] - 0.5);
    const c = g.map(Math.floor);
    if (c.some((v, i) => v < 0 || v + 1 >= CELLS[i])) return 1;
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const o = [k & 1, (k >> 1) & 1, k >> 2];
      const w = o.reduce((m, v, i) => m * (v ? g[i] - c[i] : 1 - g[i] + c[i]), 1);
      sum += w * this.data[(c[0] + o[0] + CELLS[0] * (c[1] + o[1] + CELLS[1] * (c[2] + o[2]))) * 4];
    }
    return sum / 255;
  }

  /** For scene.environmentNode: the environment map as each surface sees it. */
  environment(texture: Texture): any {
    return new (OccludedSky as any)(pmremTexture(texture), this.volumes);
  }
}

class OccludedSky extends Node {
  private readonly env: any;
  private readonly volumes: Data3DTexture;

  constructor(env: any, volumes: Data3DTexture) {
    super('vec3');
    this.env = env;
    this.volumes = volumes;
  }

  override setup(builder: any) {
    const { context } = builder;
    // three asks for this node twice: for the irradiance (a constant level) and for reflections.
    const direction: any = context.getUV(this.env, builder);
    const level: any = context.getTextureLevel(this.env);
    const irradiance = level.isConstNode === true;

    const at: any = positionWorld.add(normalWorld.mul(vec3(...LIFT))).sub(vec3(...MIN)).div(vec3(CELLS[0] * CELL[0], CELLS[1] * CELL[1], CELLS[2] * CELL[2]));
    const within = (v: any, lo: any, hi: any) => step(lo, v).mul(step(v, hi));
    const inGrid: any = within(at.x, 0, 1).mul(within(at.y, 0, 1)).mul(within(at.z, 0, 1));

    // Half a cell inside each volume, so that none blends into the next.
    const z = clamp(at.z, 0.5 / CELLS[2], 1 - 0.5 / CELLS[2]);
    const volume = (i: number): any => texture3D(this.volumes, vec3(at.xy, z.add(i).div(3)), 0);
    const seen: any = volume(0);
    const toward: any = seen.yzw.sub(0.5).mul(3);
    // The blurrier the lookup, the less its direction matters.
    const sharpness: any = irradiance ? float(2 / 3) : float(1).sub(level.mul(1 / 3));
    const visible: any = saturate(seen.x.add(dot(toward, direction).mul(sharpness)));

    const zenith = (pmremTexture as any)(this.env.value, vec3(0, 1, 0), float(1)).rgb;
    const sun = vec3(U.sunColor as any).mul(U.sunIntensity.mul(saturate(U.sunDir.y)).mul(1 / Math.PI / ENVIRONMENT_INTENSITY));
    // Bounced light comes from where the sky does not: a deck facing open sky does not light itself.
    const blocked = clamp(float(1).sub(visible).div(float(1).sub(seen.x).max(0.1)), 0, 2);
    let bounced: any = volume(1).rgb.mul(zenith).add(volume(2).rgb.mul(sun)).mul(inGrid).mul(blocked);
    let direct: any = mix(float(1), visible, inGrid);

    if (irradiance) {
      // Inside the Bridge the light probes carry all the diffuse light.
      const B = DIMS.BRIDGE;
      const p = positionWorld;
      const room = within(p.x, B.x0, B.x1).mul(within(p.y, B.floor - 0.01, B.floor + B.height + 0.01)).mul(within(p.z, B.z0, B.z1));
      direct = direct.mul(float(1).sub(room));
      bounced = bounced.mul(float(1).sub(room));
    }
    return this.env.mul(direct).add(bounced);
  }
}
