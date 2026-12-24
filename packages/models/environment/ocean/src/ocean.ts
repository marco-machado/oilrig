import {
  Color,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshPhysicalNodeMaterial,
  Sphere,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  If,
  cameraFar,
  cameraNear,
  cameraPosition,
  color,
  dot,
  exp,
  float,
  floor,
  fwidth,
  length,
  linearDepth,
  log2,
  max,
  min,
  mix,
  modelWorldMatrixInverse,
  mx_noise_float,
  normalize,
  positionGeometry,
  positionLocal,
  positionPrevious,
  positionWorld,
  pow,
  saturate,
  screenUV,
  select,
  sin,
  smoothstep,
  sqrt,
  texture,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
  viewportDepthTexture,
  viewportSharedTexture,
} from 'three/tsl';
import { OceanSimulation } from './simulation.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Camera-centered radial grid in the XZ plane. */
function radialGrid(rings: number, sectors: number, spacing: number, soften: number) {
  const radii = new Float64Array(rings + 1);
  for (let i = 1; i <= rings; i++) {
    const g = 1 + (i - 1) / soften;
    radii[i] = radii[i - 1] + spacing * g * g;
  }
  const vertexCount = rings * sectors + 1;
  const pos = new Float32Array(vertexCount * 3);
  const step = (Math.PI * 2) / sectors;
  for (let i = 1; i <= rings; i++) {
    const r = radii[i];
    const off = (i % 2) * 0.5 * step;
    let p = (1 + (i - 1) * sectors) * 3;
    for (let j = 0; j < sectors; j++, p += 3) {
      pos[p] = r * Math.cos(j * step + off);
      pos[p + 2] = r * Math.sin(j * step + off);
    }
  }
  const idx = new Uint32Array(sectors * 3 + (rings - 1) * sectors * 6);
  let k = 0;
  for (let j = 0; j < sectors; j++) {
    idx[k++] = 0;
    idx[k++] = 1 + j;
    idx[k++] = 1 + ((j + 1) % sectors);
  }
  for (let i = 1; i < rings; i++) {
    const a = 1 + (i - 1) * sectors;
    const b = 1 + i * sectors;
    const shift = i % 2 === 0;
    for (let j = 0; j < sectors; j++) {
      const j2 = (j + 1) % sectors;
      if (shift) {
        idx[k++] = a + j; idx[k++] = b + j; idx[k++] = a + j2;
        idx[k++] = a + j2; idx[k++] = b + j; idx[k++] = b + j2;
      } else {
        idx[k++] = a + j; idx[k++] = b + j2; idx[k++] = b + j;
        idx[k++] = a + j; idx[k++] = a + j2; idx[k++] = b + j2;
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(idx, 1));
  g.boundingSphere = new Sphere(new Vector3(), radii[rings]);
  return g;
}

export interface OceanQuality {
  N: number;
  rings: number;
  sectors: number;
}

const LENGTHS = [512, 96, 17];

/** Round piles intersecting the waterline in local meters. */
export type Piercing = readonly [x: number, z: number, radius: number];

const uniforms = () => ({
  time: uniform(0),
  rain: uniform(0),
  /** How strongly rotors flatten the sea, and where. */
  washSea: uniform(0),
  washCenter: uniform(new Vector2()),
  /** Also makes the waves (`update`) and bounds their height (`coversBelow`). */
  windSpeed: uniform(0),
  sunDir: uniform(new Vector3(0, 1, 0)),
  sunColor: uniform(new Color()),
  sunIntensity: uniform(0),
  fogColor: uniform(new Color()),
});
export type OceanInputs = ReturnType<typeof uniforms>;

export class Ocean {
  readonly sim: OceanSimulation;
  readonly mesh: Mesh;
  /** How far the grid reaches from the camera (m). */
  readonly radius: number;
  readonly uniforms: OceanInputs;
  private readonly material: MeshPhysicalNodeMaterial;

  /**
   * `piercings` get rings of foam. `inputs` are a host's own uniforms, so it sets them once for
   * its whole world.
   */
  constructor(renderer: WebGPURenderer, q: OceanQuality, piercings: readonly Piercing[] = [], inputs: OceanInputs = uniforms()) {
    if (!renderer.initialized || !(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
      throw new Error('Ocean requires an initialized WebGPU renderer.');
    }
    this.uniforms = inputs;
    this.sim = new OceanSimulation(renderer, q.N, LENGTHS);
    this.material = this.createMaterial(piercings);
    const grid = radialGrid(q.rings, q.sectors, 0.3, 36);
    this.radius = grid.boundingSphere!.radius;
    this.mesh = new Mesh(grid, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    // Opaque, drawn last in the opaque pass: its own refraction copy then holds everything
    // under the surface, and transmissive glass (which samples the opaque pass) sees the sea.
    this.mesh.renderOrder = 10;
    this.mesh.name = 'ocean';
  }

  private createMaterial(pts: readonly Piercing[]) {
    const cascades = this.sim.cascades;
    const N = this.sim.N;
    const mat = new MeshPhysicalNodeMaterial();
    mat.side = DoubleSide;
    mat.ior = 1.333;
    mat.metalness = 0;
    const U = this.uniforms;
    // Snap the grid independently for each camera, including offscreen passes.
    const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
    const origin = floor(eye.xz.div(0.3).add(0.5)).mul(0.3);
    const worldXZ = vec2(positionGeometry.x, positionGeometry.z).add(origin);

    // Rotor downwash flattens the sea under the drone when it flies low.
    const washD = length(worldXZ.sub(U.washCenter));
    const flatten = float(1).sub(U.washSea.mul(0.55).mul(exp(washD.div(16).pow(2).negate())));
    mat.positionNode = Fn((builder: any) => {
      const disp = vec3(0).toVar();
      const camD = length(worldXZ.sub(eye.xz));
      cascades.forEach((c, i) => {
        const d = texture(c.displacement, worldXZ.div(c.lengthScale)).level(float(0)).xyz;
        // The finest cascade only matters near the eye.
        const fade = i === 2 ? smoothstep(float(400), float(120), camD) : float(1);
        disp.addAssign(d.mul(fade));
      });
      disp.mulAssign(flatten);
      const displaced = vec3(worldXZ.x.add(disp.x), disp.y, worldXZ.y.add(disp.z)).toVar();
      if (builder.needsPreviousData()) positionPrevious.assign(displaced);
      return displaced;
    })();

    const wxz = varying(worldXZ);
    const footprint = max(fwidth(wxz.x), fwidth(wxz.y)).max(1e-3).toVar();
    const V = normalize(cameraPosition.sub(positionWorld)).toVar();
    const viewDist = length(cameraPosition.sub(positionWorld)).toVar();

    // Band-limited normal and foam from all cascades (pure expressions: no assignments
    // outside a Fn stack).
    let d: any = vec2(0);
    let dz: any = vec2(0);
    let lostVar: any = float(0);
    let foamF: any = float(0);
    for (const c of cascades) {
      const texel = c.lengthScale / N;
      const lod = log2(footprint.div(texel)).max(0);
      const uv = wxz.div(c.lengthScale);
      const s = texture(c.derivatives, uv).level(lod);
      const w = saturate(float(c.lengthScale / 30).div(footprint));
      d = d.add(vec2(s.x, s.y).mul(w));
      dz = dz.add(vec2(s.z, s.w).mul(w));
      lostVar = lostVar.add(s.x.mul(s.x).add(s.y.mul(s.y)).mul(float(1).sub(w.mul(w))));
      const turb = texture(c.displacement, uv).level(lod).w;
      foamF = max(foamF, float(1).sub(turb));
    }
    const slopeX = d.x.div(float(1).add(dz.x));
    const slopeZ = d.y.div(float(1).add(dz.y));
    // The optional terms below cost 3D noise per pixel, so each is evaluated only when it
    // can show: uniform conditions branch the same way for the whole draw, which is free.
    // Rain roughens the surface with fine ripples.
    const ripple = Fn(() => {
      const r = float(0).toVar();
      If(U.rain.greaterThan(0.001).and(viewDist.lessThan(60)), () => {
        r.assign(mx_noise_float(vec3(wxz.mul(6), U.time.mul(4))).mul(U.rain).mul(0.08).mul(smoothstep(60, 5, viewDist)));
      });
      return r;
    })();
    // Rotor wash: rings of ripples racing outward from under the drone.
    const wv = wxz.sub(U.washCenter);
    const wd = length(wv).max(0.5);
    const wEnv = U.washSea.mul(exp(wd.div(24).pow(2).negate())).toVar();
    const washOn = wEnv.greaterThan(0.002);
    const wRip = Fn(() => {
      const r = float(0).toVar();
      If(washOn, () => {
        const wPhase = wd.mul(1.7).sub(U.time.mul(9));
        r.assign(sin(wPhase).mul(wEnv).mul(0.35).mul(mx_noise_float(vec3(wxz.mul(0.8), U.time.mul(0.7))).mul(0.5).add(0.75)));
      });
      return r;
    })();
    const wDir = wv.div(wd);
    const Nw = normalize(vec3(slopeX.negate().add(ripple).add(wDir.x.mul(wRip)), float(1), slopeZ.negate().sub(ripple).add(wDir.y.mul(wRip)))).toVar();
    mat.normalNode = transformNormalToView(Nw);

    // Foam: whitecaps from the accumulator plus wash around the legs.
    const foamBase = saturate(foamF.sub(0.58).mul(2.4));
    // The pile stays fixed as the waves displace the surface horizontally.
    const pw = positionLocal.xz;
    // Wash rings around the legs and piles: only near the platform's footprint.
    const xs = pts.length ? pts.map((p) => p[0]) : [0];
    const zs = pts.length ? pts.map((p) => p[1]) : [0];
    const near = pw.x
      .greaterThan(Math.min(...xs) - 6)
      .and(pw.x.lessThan(Math.max(...xs) + 6))
      .and(pw.y.greaterThan(Math.min(...zs) - 6))
      .and(pw.y.lessThan(Math.max(...zs) + 6));
    const waveEnergy = saturate(U.windSpeed.div(12));
    const legFoam = pts.length === 0 ? float(0) : Fn(() => {
      const f = float(0).toVar();
      If(near, () => {
        let ringFoam: any = float(0);
        for (const [x, z, r] of pts) {
          const dist = length(pw.sub(vec2(x, z))).sub(r);
          ringFoam = max(ringFoam, exp(dist.mul(dist).mul(-1.6)).mul(0.9));
        }
        f.assign(ringFoam.mul(waveEnergy.mul(0.8).add(0.25)));
        If(f.greaterThan(0.001), () => {
          const streaks = mx_noise_float(vec3(wxz.mul(vec2(0.6, 0.6)), U.time.mul(0.05))).mul(0.5).add(0.5);
          f.mulAssign(streaks.add(0.3));
        });
      });
      return f;
    })();
    // Broken, ragged rings rather than clean circles: the ring phase is jittered by noise.
    const washFoam = Fn(() => {
      const f = float(0).toVar();
      If(washOn, () => {
        const wNoise = mx_noise_float(vec3(wxz.mul(0.45), U.time.mul(0.9))).mul(0.5).add(0.5);
        const wRing = smoothstep(0.62, 0.95, sin(wd.mul(0.9).add(wNoise.mul(4)).sub(U.time.mul(6))).mul(0.5).add(0.5));
        f.assign(
          wEnv.mul(wRing.mul(0.35).add(smoothstep(9, 2, wd).mul(0.3))).mul(smoothstep(0.35, 0.8, mx_noise_float(vec3(wxz.mul(1.3), U.time.mul(1.5))).mul(0.5).add(0.5))),
        );
      });
      return f;
    })();
    const foam = Fn(() => {
      const f = saturate(max(max(foamBase, washFoam), legFoam)).toVar();
      If(f.greaterThan(0.001), () => {
        const bubbles = smoothstep(-0.2, 0.5, mx_noise_float(vec3(wxz.mul(3.1), U.time.mul(0.3))));
        f.mulAssign(bubbles.mul(0.6).add(0.4));
      });
      return f;
    })().toVar();

    const NoV = saturate(dot(Nw, V)).max(1e-3);
    const F = float(0.02).add(float(0.98).mul(pow(float(1).sub(NoV), 5))).toVar();

    // Refraction with depth-based absorption, so the submerged jacket shows through.
    const nearScale = float(1).div(viewDist.mul(0.05).add(1));
    const rUV = screenUV.add(vec2(Nw.x, Nw.z).mul(0.06).mul(nearScale)).toVar();
    const fragLin = linearDepth();
    const range = cameraFar.sub(cameraNear);
    const depth = viewportDepthTexture(rUV, float(0));
    const sceneLinR = linearDepth(depth).toVar();
    const useR = sceneLinR.greaterThan(fragLin);
    const uvFinal = select(useR, rUV, screenUV);
    // Reuse the refracted depth unless it hit foreground geometry. Both reads must
    // reference the same viewport node so three only copies the depth buffer once.
    const sceneLin = Fn(() => {
      const z = sceneLinR.toVar();
      If(useR.not(), () => {
        z.assign(linearDepth(depth.sample(screenUV)));
      });
      return z;
    })();
    const thickness = max(sceneLin.sub(fragLin).mul(range), 0).toVar();
    const sigma = vec3(0.45, 0.11, 0.09);
    // The scene behind the surface was lit by full sunlight, so add the depth the light
    // traveled down to reach it: deep members fade out instead of glowing green.
    const depthBelow = thickness.mul(saturate(V.y));
    const T = exp(sigma.negate().mul(thickness.add(depthBelow).mul(1.3)));
    const ambient = U.fogColor.rgb.mul(0.55).add(U.sunColor.rgb.mul(U.sunIntensity.mul(saturate(U.sunDir.y)).mul(0.0028)));
    const deep: any = color(0x02303d);
    const inscatter = deep.mul(ambient).mul(float(1).sub(T));
    // Light scattered through thin wave crests facing away from the sun.
    const L = vec3(U.sunDir);
    // The vertex stage has already displaced the grid above its local waterline.
    const height = positionLocal.y;
    const sss = color(0x1f9c8f)
      .mul(pow(saturate(dot(V, L.negate()).add(0.25)), 3))
      .mul(saturate(height.mul(0.6).add(0.3)))
      .mul(U.sunColor.rgb.mul(U.sunIntensity.mul(0.0035)))
      .mul(smoothstep(600, 60, viewDist));
    // Blue attenuates slowest. Once even that channel is zero, nothing behind
    // the water contributes (in particular, the sky at the far plane).
    const transmitted = Fn(() => {
      const light = vec3(0).toVar();
      If(T.b.greaterThan(0), () => {
        light.assign(viewportSharedTexture(uvFinal, float(0)).rgb.mul(T));
      });
      return light;
    })();
    const body = transmitted.add(inscatter).add(sss);
    mat.emissiveNode = body.mul(float(1).sub(F)).mul(float(1).sub(foam));

    mat.colorNode = mix(color(0x000000), color(0xe8eef0), foam);
    const rough = min(sqrt(float(0.0016).add(lostVar.mul(0.5)).add(saturate(footprint.mul(0.004)).mul(0.04))), 0.35);
    mat.roughnessNode = mix(rough.add(U.rain.mul(0.08)), float(0.9), foam);
    return mat;
  }

  /** Advances the waves to `time` (s) in a wind of `uniforms.windSpeed` (m/s) from `windDirection` (compass degrees). */
  update(time: number, dt: number, windDirection: number) {
    this.sim.setWind(this.uniforms.windSpeed.value, windDirection);
    this.sim.update(time, dt);
  }

  /**
   * For a camera `height` meters above mean sea level: the y of the highest unit view direction
   * that is sure to end on the sea. Everything lower in the view is covered by this mesh, so
   * what lies behind it there cannot show (the water absorbs it long before the far plane).
   * -2, which no direction is below, when a crest might reach the camera.
   */
  coversBelow(height: number) {
    // The surface height's standard deviation, measured with this spectrum (five points for 25 s
    // per weather, the game's `tender.state.heights`): 1.26 m at 5 m/s, 1.46 at 7, 1.93 at 11, 2.45 at 17
    // and no more above that. Measure again if the spectrum's scale or swell changes.
    const sigma = Math.min(2.5, 0.77 + 0.1 * this.uniforms.windSpeed.value);
    // Five deviations: a crest that high passes a given point about once in months.
    if (height <= 5 * sigma) return -2;
    // The rim is long, so somewhere on it a trough runs deeper than that; it also moves
    // sideways with the waves, and the grid's center snaps to the camera.
    const drop = height + 6.5 * sigma;
    return -drop / Math.hypot(drop, this.radius * 0.95);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.sim.dispose();
  }
}
