// Physical sky: Preetham scattering and procedural clouds adapted from three.js
// SkyMesh (MIT), extended with a rotating star field, a phase-lit moon, haze/fog,
// storm darkening and lightning.
import { CLOUD_LAYER, type CloudState, cloudUVPerMetre, stepClouds } from '@oilrig/model-api';
import { BackSide, BoxGeometry, MathUtils, Mesh, NodeMaterial, Vector2, Vector3 } from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  abs,
  acos,
  add,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  modelViewProjection,
  mul,
  mx_noise_float,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  sqrt,
  sub,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

/**
 * Where cloud stops being broken: up to `from` of cover the sky counts as open, however cloudy,
 * and from `to` up it is one unbroken deck. In between the sun's beam goes and the sky turns gray.
 */
const CLOSING = { from: 0.55, to: 0.95 };
const LUMA = [0.2126, 0.7152, 0.0722] as const;
const CLOUD_SUN = 0.22 * 0.04;
const CLOUD_STORM = 0.4;
const MEAN_SHADE = 0.7;
const STAR_PERIOD = 60;

/**
 * How closed the sky is: 0 open, 1 under a thick unbroken deck. `thickness` is the sky's own
 * cloudDensity (0.35 thin to 1 thick). The shader shapes and grays its clouds by the same
 * measure.
 */
export function closedSky(cover: number, thickness: number) {
  return Math.min(1, MathUtils.smoothstep(cover, CLOSING.from, CLOSING.to) * thickness);
}

/** `level`: the sunE at which the scattered light needs no help. `max`: the most it is raised, by eye. */
const LOW_SUN = { level: 840, max: 8 };

/**
 * How much the sky's scattered light is raised for this height of the sun. The Preetham terms
 * let it fall with sunE to the power of 1.5 as the sun sinks, but the sunlight on the world
 * (Atmosphere) loses only what the air takes out of it, so the two drift apart: 7° above the
 * horizon the sky stood some 19 times too dark for its sun against a standard clear sky
 * (illuminance of sky and sun, IES), 4 times at noon. This gives one power of sunE back, which
 * keeps the sky about as bright from noon until the sun is 7° up. Below that it fades into dusk,
 * and with the sun down nothing is raised. Raising it the full 19 times bleached the horizon.
 *
 * `clear` is how much of this sky is open air: 0 under a closed deck, which is dark on purpose,
 * and in fog, whose own color comes from the horizon and whited everything out when raised.
 * The shader (OceanSky.gain) and skyRadiance (SkyParams.gain) must be given the same value.
 */
export function skyGain(sunY: number, clear: number): number {
  const e = sunE(sunY);
  const open = Math.min(LOW_SUN.max, LOW_SUN.level / Math.max(e, 1));
  const up = Math.min(1, e / sunE(0));
  return 1 + (open - 1) * up * clear;
}

const scalar = () => uniform(0);
const heading = () => uniform(new Vector2());
export interface SkyInputs {
  /** Unit vector the wind blows toward, in XZ. */
  windDir: ReturnType<typeof heading>;
  lightning: ReturnType<typeof scalar>;
}

export interface SkyWeather {
  cloudCover: number;
  /** 0 thin to 1 thick. */
  cloudDensity: number;
  storm: number;
  haze: number;
  /** At the ground (m/s). */
  windSpeed: number;
}

export class OceanSky extends Mesh<BoxGeometry, NodeMaterial> {
  readonly starTime = uniform(0);
  readonly windDir: SkyInputs['windDir'];
  readonly lightning: SkyInputs['lightning'];
  readonly turbidity = uniform(2.2);
  readonly rayleigh = uniform(1.2);
  readonly mieCoefficient = uniform(0.005);
  readonly mieDirectionalG = uniform(0.8);
  /** See skyGain(). */
  readonly gain = uniform(1);
  readonly sunPosition = uniform(new Vector3(0, 1, 0));
  readonly moonPosition = uniform(new Vector3(0, -1, 0));
  readonly moonIllumination = uniform(1);
  readonly starEx = uniform(new Vector3(1, 0, 0));
  readonly starEy = uniform(new Vector3(0, 1, 0));
  readonly starPole = uniform(new Vector3(0, 0, 1));
  readonly cloudScale = uniform(CLOUD_LAYER.scale);
  readonly cloudSpeed = uniform(CLOUD_LAYER.speed);
  readonly cloudCoverage = uniform(0.3);
  readonly cloudDensity = uniform(0.4);
  readonly cloudElevation = uniform(CLOUD_LAYER.elevation);
  readonly haze = uniform(0);
  readonly storm = uniform(0);
  /** Overall dimming under thick overcast and storms. */
  readonly dim = uniform(1);
  readonly cloudTime = uniform(0);
  /** Distance carried downwind in world metres (x, z). */
  readonly cloudDrift = new Vector2();
  readonly cloudOffset = uniform(new Vector2());
  readonly overcast = uniform(0);
  readonly closed = uniform(0);
  /**
   * View directions whose y is below this are left black. A host's main pass sets it to where its
   * sea surely covers the sky: drawn later, the sea cannot keep the GPU from shading what it
   * hides, at 1440p the sky under the whole sea every frame. -2 shades everything, as environment
   * maps and light probes need.
   */
  readonly hiddenBelow = uniform(-2);

  /** `inputs`: a host's own uniforms, so it sets them once for its whole world. */
  constructor(inputs: SkyInputs = { windDir: heading(), lightning: scalar() }) {
    const material = new NodeMaterial();
    super(new BoxGeometry(1, 1, 1), material);
    this.windDir = inputs.windDir;
    this.lightning = inputs.lightning;
    this.frustumCulled = false;
    this.renderOrder = -1000;

    const vSunDirection = varyingProperty('vec3');
    const vSunE = varyingProperty('float');
    const vBetaR = varyingProperty('vec3');
    const vBetaM = varyingProperty('vec3');
    /* eslint-disable @typescript-eslint/no-explicit-any */

    const vertexNode = Fn(() => {
      const e = float(2.718281828459045);
      const totalRayleigh = vec3(5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5);
      const MieConst = vec3(1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14);
      const cutoffAngle = float(1.6110731556870734);
      const steepness = float(1.5);
      const EE = float(1000.0);
      const sunDirection = normalize(this.sunPosition);
      vSunDirection.assign(sunDirection);
      const zenithAngleCos = clamp(sunDirection.y, -1, 1);
      vSunE.assign(EE.mul(max(0.0, float(1.0).sub(pow(e, cutoffAngle.sub(acos(zenithAngleCos)).div(steepness).negate())))));
      vBetaR.assign(totalRayleigh.mul(this.rayleigh));
      const c = float(0.2).mul(this.turbidity).mul(10e-18);
      const totalMie = float(0.434).mul(c).mul(MieConst);
      vBetaM.assign(totalMie.mul(this.mieCoefficient));
      const position: any = modelViewProjection;
      position.z.assign(position.w);
      return position;
    })();

    const hash3 = Fn(([p]: any[]) => {
      const q: any = fract(p.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
      q.addAssign(dot(q, q.yxz.add(33.33)));
      return fract(q.xxy.add(q.yxx).mul(q.zyx));
    });

    const colorNode = Fn(() => {
      const pi = float(3.141592653589793);
      const rayleighZenithLength = float(8.4e3);
      const mieZenithLength = float(1.25e3);
      const sunAngularDiameterCos = float(0.9999566769464484);
      const THREE_OVER_SIXTEENPI = float(0.05968310365946075);
      const ONE_OVER_FOURPI = float(0.07957747154594767);

      const direction = normalize(positionWorld.sub(cameraPosition)).toVar();
      const sky = vec3(0).toVar();
      If(direction.y.greaterThanEqual(this.hiddenBelow), () => {
        const zenithAngle = acos(max(0.0, direction.y));
        const inverse = float(1.0).div(
          cos(zenithAngle).add(float(0.15).mul(pow(float(93.885).sub(zenithAngle.mul(180.0).div(pi)), -1.253))),
        );
        const sR = rayleighZenithLength.mul(inverse);
        const sM = mieZenithLength.mul(inverse);
        const Fex = exp(mul(vBetaR, sR).add(mul(vBetaM, sM)).negate()).toVar();
        const cosTheta = dot(direction, vSunDirection);
        // This remapping is closer to the CIE standard clear sky when the sun is 45° up or lower.
        const c = cosTheta.mul(0.5).add(0.5);
        const rPhase = THREE_OVER_SIXTEENPI.mul(float(1.0).add(pow(c, 2.0)));
        const betaRTheta = vBetaR.mul(rPhase);
        const g2 = pow(this.mieDirectionalG, 2.0);
        const inv = float(1.0).div(pow(float(1.0).sub(float(2.0).mul(this.mieDirectionalG).mul(cosTheta)).add(g2), 1.5));
        const mPhase = ONE_OVER_FOURPI.mul(float(1.0).sub(g2)).mul(inv);
        const betaMTheta = vBetaM.mul(mPhase);
        const Lin = pow(vSunE.mul(add(betaRTheta, betaMTheta).div(add(vBetaR, vBetaM))).mul(sub(1.0, Fex)), vec3(1.5)).toVar();
        Lin.mulAssign(
          mix(
            vec3(1.0),
            pow(vSunE.mul(add(betaRTheta, betaMTheta).div(add(vBetaR, vBetaM))).mul(Fex), vec3(1.0 / 2.0)),
            clamp(pow(sub(1.0, vSunDirection.y), 5.0), 0.0, 1.0),
          ),
        );
        Lin.mulAssign(this.gain);
        const L0 = vec3(0.1).mul(Fex);
        const sundisc = smoothstep(sunAngularDiameterCos, sunAngularDiameterCos.add(0.00002), cosTheta);
        const sundiscColor = min(vSunE.mul(Fex), 80.0).mul(760.0).mul(sundisc);
        const texColor = add(Lin, L0).mul(0.04).add(sundiscColor).add(vec3(0.0, 0.0003, 0.00075)).toVar();

        // Night: deep blue airglow, stars fixed to the rotating celestial sphere, moon.
        const night = smoothstep(0.05, -0.18, vSunDirection.y).toVar();
        const horizonFade = smoothstep(-0.02, 0.12, direction.y);
        const horizonGlow = float(1).sub(max(direction.y, 0.0)).pow(3.0).mul(2.0).add(1.0);
        texColor.addAssign(vec3(0.0022, 0.0034, 0.0075).mul(night).mul(horizonGlow));
        const eq = vec3(dot(direction, this.starEx), dot(direction, this.starEy), dot(direction, this.starPole));
        // Stars and the moon cost a few hashes and a noise per pixel: only where they can show.
        const starAcc = float(0).toVar();
        const scales = [140, 260];
        If(night.greaterThan(0.0), () => {
          for (const scale of scales) {
            const cell = floor(eq.mul(scale));
            const h: any = hash3(cell);
            const center = cell.add(0.5).add(h.sub(0.5).mul(0.7)).div(scale);
            const d = length(normalize(eq).sub(normalize(center))).mul(scale);
            const present = smoothstep(0.93, 0.97, h.x);
            const mag = pow(h.z, 6.0).mul(2.2).add(0.12);
            const tw = sqrt(fract(h.y.mul(91.7).add(this.starTime.mul(floor(h.y.add(0.5).mul(5 * STAR_PERIOD))).div(STAR_PERIOD)))).mul(0.4).add(0.6);
            starAcc.addAssign(present.mul(mag).mul(tw).mul(smoothstep(0.22, 0.0, d)));
          }
        });
        texColor.addAssign(vec3(0.8, 0.86, 1.0).mul(starAcc).mul(0.06).mul(night).mul(horizonFade).mul(float(1).sub(this.haze)));

        const moonDir = normalize(this.moonPosition);
        const moonVisible = smoothstep(-0.05, 0.03, moonDir.y).toVar();
        If(moonVisible.greaterThan(0.0), () => {
          const moonR = float(0.0095);
          const md = direction.sub(moonDir.mul(dot(direction, moonDir)));
          const mr = length(md).div(moonR);
          const facing = smoothstep(0.0, 0.001, dot(direction, moonDir));
          const moonDisc = smoothstep(1.0, 0.94, mr).mul(facing).toVar();
          const surface = float(0).toVar();
          If(moonDisc.greaterThan(0.0), () => {
            const sphereN = normalize(md.div(moonR).sub(moonDir.mul(sqrt(max(float(1).sub(mr.mul(mr)), 0.0)))));
            const lit = smoothstep(-0.08, 0.12, dot(sphereN, vSunDirection));
            const maria = mx_noise_float(md.div(moonR).mul(2.3)).mul(0.5).add(0.5).mul(0.3).add(0.72);
            surface.assign(moonDisc.mul(lit).mul(maria).mul(0.18));
          });
          const moonGlow = pow(max(dot(direction, moonDir), 0.0), 900.0).mul(0.004).add(pow(max(dot(direction, moonDir), 0.0), 40.0).mul(0.0006));
          texColor.addAssign(vec3(1.0, 0.97, 0.9).mul(surface.add(moonGlow.mul(this.moonIllumination))).mul(moonVisible));
        });

        If(direction.y.greaterThan(0.0).and(this.cloudCoverage.greaterThan(0.0)), () => {
          const gradient: any = Fn(([i]: any[]) => {
            const p: any = fract(i.xyx.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
            p.addAssign(dot(p, p.yzx.add(33.33)));
            return fract(p.xx.add(p.yz).mul(p.zy)).mul(2.0).sub(1.0);
          });
          const noise = Fn(([p]: any[]) => {
            const i: any = floor(p);
            const f: any = fract(p);
            const u = f.mul(f).mul(f).mul(f.mul(f.mul(6.0).sub(15.0)).add(10.0));
            const a = dot(gradient(i), f);
            const b = dot(gradient(i.add(vec2(1.0, 0.0))), f.sub(vec2(1.0, 0.0)));
            const cc = dot(gradient(i.add(vec2(0.0, 1.0))), f.sub(vec2(0.0, 1.0)));
            const d = dot(gradient(i.add(vec2(1.0, 1.0))), f.sub(vec2(1.0, 1.0)));
            return mix(mix(a, b, u.x), mix(cc, d, u.x), u.y).mul(1.6);
          });
          const fbm = Fn(([position, drift]: any[]) => {
            const p: any = vec2(position).toVar();
            const result = float(0.0).toVar();
            const amplitude = float(1.0).toVar();
            Loop(5, () => {
              result.addAssign(amplitude.mul(noise(p)));
              amplitude.mulAssign(0.5);
              p.mulAssign(2.0).addAssign(drift);
            });
            return result;
          });
          const elevation = mix(1.0, 0.1, this.cloudElevation);
          const cloudUV = direction.xz.div(direction.y.mul(elevation)).toVar();
          cloudUV.mulAssign(this.cloudScale);
          cloudUV.addAssign(this.cloudOffset);
          const evolve = this.cloudTime.mul(this.cloudSpeed).mul(300.0);
          const cloudNoise = fbm(cloudUV.mul(1000.0), evolve).mul(0.7).add(0.5).clamp(0.0, 1.0).toVar();
          const region = noise(cloudUV.mul(300.0)).mul(0.37).add(0.5).toVar();
          const cov = clamp(this.cloudCoverage.add(region.sub(0.5).mul(mix(0.6, 0.0, smoothstep(0.75, 0.95, this.cloudCoverage)))).add(smoothstep(0.8, 1.0, this.cloudCoverage).mul(0.5)), 0.0, 1.5);
          const threshold = sub(1.0, cov).toVar();
          const cloudMask = smoothstep(threshold, threshold.add(0.3), cloudNoise).toVar();
          const hf = smoothstep(0.0, add(0.03, mul(0.06, this.cloudElevation)), direction.y);
          cloudMask.mulAssign(hf);
          const dayFactor = smoothstep(-0.08, 0.3, vSunDirection.y);
          const sunColor = vSunE.mul(Fex).mul(CLOUD_SUN).toVar();
          const skyAmbient = Lin.mul(0.04).add(vec3(0.0, 0.0003, 0.00075));
          const depth = max(0.0, cloudNoise.sub(threshold)).toVar();
          const beer = exp(depth.mul(-4.0)).toVar();
          const powder = sub(1.0, beer.mul(beer));
          const shade = mix(0.45, 1.0, beer.mul(powder).mul(2.6).clamp(0.0, 1.0));
          const silver = float(0.51).div(pow(sub(1.49, cosTheta.mul(1.4)), 1.5)).clamp(0.0, 3.0);
          const edge = cloudMask.mul(sub(1.0, cloudMask)).mul(4.0);
          const cloudColor = skyAmbient.add(sunColor.mul(shade)).toVar();
          cloudColor.addAssign(sunColor.mul(silver).mul(edge).mul(0.6));
          cloudColor.mulAssign(dayFactor.max(0.03));
          // Moonlit cloud tops and storm darkening.
          cloudColor.addAssign(vec3(0.0016, 0.0018, 0.0024).mul(this.moonIllumination).mul(shade).mul(night).mul(moonVisible));
          // Thick overcast is gray rather than sky-blue; storm cores darker still.
          const cl = dot(cloudColor, vec3(...LUMA));
          cloudColor.assign(mix(cloudColor, vec3(cl).mul(vec3(0.96, 1.0, 1.05)), this.overcast));
          // A closed deck has no gaps to give it shape, so its thickness shows as light and
          // dark instead: brighter where it is thin, darker under the cores.
          const closed = this.closed;
          const billow = mix(1.22, 0.72, smoothstep(0.2, 0.85, cloudNoise)).mul(mix(1.1, 0.86, region));
          cloudColor.mulAssign(mix(1.0, billow, closed));
          cloudColor.mulAssign(float(1).sub(this.storm.mul(CLOUD_STORM).mul(depth.mul(2.0).clamp(0.3, 1.0))));
          const alpha = sub(1.0, exp(depth.mul(this.cloudDensity).mul(-12.0))).mul(hf).toVar();
          texColor.subAssign(L0.mul(0.04).add(sundiscColor).mul(alpha));
          texColor.assign(max(texColor, vec3(0)));
          // The air between the eye and the cloud. Under broken cloud the sun lights it and it
          // scatters the blue of the open sky, more of it the further the cloud is. Under a closed
          // deck only the deck lights it: it pales the cloud towards the horizon just the same,
          // but to gray, and by the same amount in every color.
          const luma = vec3(...LUMA);
          const air = mix(texColor, vec3(dot(texColor, luma)).mul(vec3(0.96, 1.0, 1.05)), closed);
          const reach = mix(Fex, vec3(dot(Fex, luma)), closed);
          const cloudAerial = mix(air, cloudColor, reach);
          texColor.assign(mix(texColor, cloudAerial, alpha));
        });

        // Haze/fog toward the horizon, then lightning.
        const lum = dot(texColor, vec3(...LUMA));
        const hazeCol = vec3(lum).mul(vec3(0.95, 1.0, 1.06)).max(vec3(0.0006, 0.0008, 0.001));
        const hazeAmt = this.haze.mul(float(1).sub(smoothstep(0.0, mix(0.15, 0.6, this.haze), abs(direction.y))));
        texColor.assign(mix(texColor, hazeCol, hazeAmt.clamp(0, 1)));
        texColor.mulAssign(this.dim);
        texColor.addAssign(vec3(0.75, 0.8, 1.0).mul(this.lightning).mul(0.6));
        sky.assign(texColor);
      });
      return vec4(sky, 1.0);
    })();

    material.side = BackSide;
    material.depthWrite = false;
    material.fog = false;
    material.vertexNode = vertexNode;
    material.colorNode = colorNode;
  }

  /**
   * Sets the clouds and the air. A host can supply clouds already advanced to this frame.
   * Returns what a host lights its world by: how `closed` the deck is
   * (closedSky), how much it dims the sky and the sky's `gain` (skyGain).
   */
  setWeather(dt: number, sun: Vector3, { cloudCover, cloudDensity, storm, haze, windSpeed }: SkyWeather, clouds?: CloudState) {
    this.sunPosition.value.copy(sun);
    const thickness = 0.35 + 0.65 * cloudDensity;
    this.cloudCoverage.value = cloudCover;
    this.cloudDensity.value = thickness;
    this.storm.value = storm;
    this.haze.value = haze;
    this.turbidity.value = 2.2 + 5 * haze;
    const overcast = this.overcast.value = Math.min(1, cloudCover * cloudCover * thickness);
    const dim = this.dim.value = (1 - 0.72 * overcast) * (1 - 0.5 * storm);
    const closed = this.closed.value = closedSky(cloudCover, thickness);
    const gain = this.gain.value = skyGain(sun.y, (1 - closed) * (1 - MathUtils.smoothstep(haze, 0.05, 0.6)));
    // Each star completes a whole number of cycles per period, so the wrap is invisible.
    this.starTime.value = (this.starTime.value + dt) % STAR_PERIOD;
    const uvPerMetre = cloudUVPerMetre(this.cloudScale.value, this.cloudElevation.value);
    const layer = clouds ?? stepClouds(
      { x: this.cloudDrift.x, z: this.cloudDrift.y, time: this.cloudTime.value },
      windSpeed, this.windDir.value, dt, uvPerMetre, this.cloudSpeed.value,
    );
    this.cloudDrift.set(layer.x, layer.z);
    this.cloudTime.value = layer.time;
    // To move the layer downwind, sample upwind by the distance it has travelled.
    this.cloudOffset.value.copy(this.cloudDrift).multiplyScalar(-uvPerMetre);
    return { closed, dim, gain };
  }

  /** Mean cloud luminance for exposure, from the open sky and direct sunlight reaching the layer. */
  cloudLuminance(open: number, sunlit: number) {
    return (open + sunlit * 1000 * CLOUD_SUN * MEAN_SHADE) * (1 - CLOUD_STORM * this.storm.value);
  }

  dispose() {
    this.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  /** Radiance of the open sky in direction `dir` (scene units, as the shader has it), without clouds. Written to `out`. */
  radiance(dir: Vector3, out: number[]) {
    return skyRadiance(this.air, this.sunPosition.value, dir, out);
  }

  /** What the air leaves of direct sunlight: its color, written to `rgb`, and its strength, returned. */
  sunlight(rgb: number[]) {
    return sunTransmittance(this.air, this.sunPosition.value, rgb);
  }

  /** The shader's inputs for the same terms on the CPU. */
  private readonly params: SkyParams = { turbidity: 0, rayleigh: 0, mieCoefficient: 0, mieDirectionalG: 0, gain: 0 };
  private get air() {
    const p = this.params;
    p.turbidity = this.turbidity.value;
    p.rayleigh = this.rayleigh.value;
    p.mieCoefficient = this.mieCoefficient.value;
    p.mieDirectionalG = this.mieDirectionalG.value;
    p.gain = this.gain.value;
    return p;
  }
}

// ---------- CPU mirror of the Preetham terms, for lighting and fog colors ----------

export interface SkyParams {
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  /** See skyGain(). */
  gain: number;
}

const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
const FLOOR = [0, 0.0003, 0.00075];

function sunE(sunY: number) {
  const zen = Math.acos(Math.max(-1, Math.min(1, sunY)));
  return 1000 * Math.max(0, 1 - Math.exp(-(1.6110731556870734 - zen) / 1.5));
}

// These run several times a frame (fog color, exposure), one color channel at a time, so they
// need no arrays to work in.

/** How much of channel `i` the air itself scatters. */
const rayleigh = (p: SkyParams, i: number) => TOTAL_RAYLEIGH[i] * p.rayleigh;

/** How much of channel `i` the haze in it scatters. */
const mie = (p: SkyParams, i: number) => 0.434 * (0.2 * p.turbidity * 10e-18) * MIE_CONST[i] * p.mieCoefficient;

/** How much air there is toward a direction of this height, against straight up. */
function airMass(dirY: number) {
  const zen = Math.acos(Math.max(0, dirY));
  return 1 / (Math.cos(zen) + 0.15 * Math.pow(93.885 - (zen * 180) / Math.PI, -1.253));
}

/** What is left of the light that comes through that much air, given what the air and the haze scatter. */
const extinction = (r: number, m: number, mass: number) => Math.exp(-(r * 8400 * mass + m * 1250 * mass));

/**
 * Sky radiance (scene units, same as the shader) for a direction. Clouds ignored. Written to
 * `out`, which is returned: pass one to keep the caller free of garbage.
 */
export function skyRadiance(p: SkyParams, sun: Vector3, dir: Vector3, out: number[] = [0, 0, 0]): number[] {
  const mass = airMass(dir.y);
  const E = sunE(sun.y);
  const cosT = dir.dot(sun);
  // Match the shader's closer fit to the CIE standard clear sky up to 45°.
  const rPhase = 0.05968310365946075 * (1 + Math.pow(cosT * 0.5 + 0.5, 2));
  const g = p.mieDirectionalG;
  const mPhase = (0.07957747154594767 * (1 - g * g)) / Math.pow(1 - 2 * g * cosT + g * g, 1.5);
  const k = Math.min(1, Math.max(0, Math.pow(1 - sun.y, 5)));
  for (let i = 0; i < 3; i++) {
    const r = rayleigh(p, i);
    const m = mie(p, i);
    const left = extinction(r, m, mass);
    const ratio = (r * rPhase + m * mPhase) / (r + m);
    let lin = Math.pow(E * ratio * (1 - left), 1.5);
    lin *= 1 + (Math.sqrt(E * ratio * left) - 1) * k;
    out[i] = (lin * p.gain + 0.1 * left) * 0.04 + FLOOR[i];
  }
  return out;
}

/**
 * Color (written to `rgb`) and relative strength (returned) of direct sunlight after
 * atmospheric extinction.
 */
export function sunTransmittance(p: SkyParams, sun: Vector3, rgb: number[]): number {
  const mass = airMass(sun.y);
  for (let i = 0; i < 3; i++) rgb[i] = extinction(rayleigh(p, i), mie(p, i), mass);
  return sunE(sun.y) / 1000;
}
