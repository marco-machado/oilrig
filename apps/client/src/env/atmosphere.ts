import { bearing, type CloudState } from '@oilrig/model-api';
import {
  type PointLight,
  CircleGeometry,
  Color,
  type CubeRenderTarget,
  MathUtils,
  Mesh,
  MeshBasicNodeMaterial,
  PMREMGenerator,
  Scene,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import { Fn, cameraPosition, exp, float, fog, length, positionWorld, uniform } from 'three/tsl';
import { SunLight } from 'three/addons/lights/SunLight.js';
import type { Celestial, WeatherState } from '@oilrig/shared';
import { OceanSky } from '@oilrig/sky';
import type { SkyVisibility } from '../render/skyVisibility.ts';
import { U } from '../state.ts';

/** The light of the "sea" below the horizon in the environment capture, as a share of the fog's. */
const GROUND = 0.32;

/** How much lamplight near the camera counts towards the exposure, against sky and sun. */
const LAMP_ADAPTATION = 0.2;

export interface AtmosphereOptions {
  cloudLayers: number;
  shadowMapSize: number;
  shadowDistance: number;
  visibility: SkyVisibility;
}

/** Drives sky, sun/moon light, image-based lighting, exposure, fog and wetness. */
export class Atmosphere {
  readonly sky: OceanSky;
  readonly sun = new SunLight(0xffffff, 1);
  private readonly pmrem: PMREMGenerator;
  private envTarget: CubeRenderTarget | null = null;
  private readonly groundLevel = uniform(GROUND);
  private readonly envScene = new Scene();
  private readonly lastEnvSun = new Vector3(0, -2, 0);
  private lastEnvCloud = -1;
  private lastEnvTime = -1e9;
  private exposure = 0.2;
  private readonly visibility: SkyVisibility;
  /** How much of the sky the camera sees, eased. */
  private skySeen = 1;
  private wet = 0;
  private flash = 0;
  private nextFlash = 5;
  private readonly sunVec = new Vector3();
  private readonly moonVec = new Vector3();
  private readonly tmp = new Vector3();
  /** Scratch for the sky model's results. */
  private readonly sunRgb = [0, 0, 0];
  private readonly radiance = [0, 0, 0];
  /** The Bridge's light on the terrace, which follows the night lights. */
  windowLights: PointLight[] = [];
  /** Called with a delay (s) when lightning strikes, so audio can play thunder. */
  onLightning: ((distanceSeconds: number) => void) | null = null;

  private readonly scene: Scene;

  constructor(renderer: WebGPURenderer, scene: Scene, opts: AtmosphereOptions) {
    this.scene = scene;
    this.visibility = opts.visibility;
    this.sky = new OceanSky(U, { cloudLayers: opts.cloudLayers });
    this.pmrem = new PMREMGenerator(renderer);
    this.sky.scale.setScalar(50);
    scene.add(this.sky);

    // Dim "sea" below the horizon in the environment capture so the lower hemisphere
    // does not light the scene like a second sky.
    const groundMat = new MeshBasicNodeMaterial();
    groundMat.colorNode = U.fogColor.mul(this.groundLevel);
    const ground = new Mesh(new CircleGeometry(400, 32), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -2;
    this.envScene.add(ground);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(opts.shadowMapSize, opts.shadowMapSize);
    this.sun.shadow.camera.far = opts.shadowDistance;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun);

    const fogFactor = Fn(() => {
      const d = length(positionWorld.sub(cameraPosition));
      return float(1).sub(exp(U.fogDensity.mul(d).negate()));
    });
    scene.fogNode = fog(U.fogColor, fogFactor());
  }

  setShadowQuality(size: number, distance: number) {
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.camera.far = distance;
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  /** `lamps`: lamplight falling around the camera (see lampLightAt), which the exposure adapts to as well. */
  update(dt: number, cameraPos: Vector3, c: Celestial, w: WeatherState, lamps = 0, clouds?: CloudState) {
    const sky = this.sky;
    this.sunVec.fromArray(c.sunDirection);
    this.moonVec.fromArray(c.moonDirection);
    sky.position.copy(cameraPos);
    sky.moonPosition.value.copy(this.moonVec);
    sky.moonIllumination.value = c.moonIllumination;
    sky.starEx.value.fromArray(c.basis.ex);
    sky.starEy.value.fromArray(c.basis.ey);
    sky.starPole.value.fromArray(c.basis.pole);
    // Wind for ocean, clouds, grass, windsock, rain.
    bearing(U.windDir.value, w.windDirection);
    U.windSpeed.value = w.windSpeed;
    U.rain.value = w.rain;
    const haze = Math.min(1, w.fog * 0.95 + w.rain * 0.35);
    const { closed, dim, gain } = sky.setWeather(dt, this.sunVec, {
      cloudCover: w.cloudCover, cloudDensity: w.cloudDensity, storm: w.storminess, haze, windSpeed: w.windSpeed,
    }, clouds);
    // The gain is the sky's. The sea and the deck do not shine with it: raised by it too, they
    // lit the undersides of roofs in the color of the sunset.
    this.groundLevel.value = GROUND / gain;

    // Wetness rises fast in rain and dries slowly.
    const target = w.rain > 0.05 ? Math.min(1, 0.4 + w.rain) : 0;
    const rate = target > this.wet ? 0.08 : 0.004;
    this.wet += (target - this.wet) * Math.min(1, rate * dt * 10);
    U.wetness.value = this.wet;

    // Direct light: the sun by day, the moon by night. Broken cloud only thins the beam. As the
    // sky closes the beam goes altogether, and the light that is left is the sky's own, by way
    // of the environment map: under rain or a storm nothing is sunlit and nothing casts a shadow.
    const cloudBlock = Math.pow(w.cloudCover, 1.5) * (0.45 + 0.5 * w.cloudDensity);
    const open = 1 - closed;
    const beam = open * open;
    const sunElev = c.sunElevation;
    const sunUp = MathUtils.smoothstep(sunElev, -1.5, 2.5);
    const rgb = this.sunRgb;
    sky.sunlight(rgb);
    const maxc = Math.max(rgb[0], rgb[1], rgb[2], 1e-6);
    const sunIrr = 150 * maxc * (1 - 0.92 * cloudBlock) * beam * sunUp;
    const moonUp = MathUtils.smoothstep(c.moonElevation, -2, 4) * (1 - sunUp);
    const moonIrr = 0.55 * c.moonIllumination * moonUp * (1 - 0.85 * cloudBlock) * beam;
    const useSun = sunIrr >= moonIrr;
    const dir = useSun ? this.sunVec : this.moonVec;
    this.sun.position.copy(dir).multiplyScalar(100);
    if (useSun) {
      this.sun.color.setRGB(rgb[0] / maxc, rgb[1] / maxc, rgb[2] / maxc);
      this.sun.intensity = sunIrr;
    } else {
      this.sun.color.setRGB(0.62, 0.72, 1.0);
      this.sun.intensity = moonIrr;
    }
    // castShadow stays on: toggling it changes the light set (every lit shader rebuilds) and
    // three 0.186 disposes the sun's shadow node while old shaders still update it, which
    // throws mid-render. Too dim to cast: fade the shadow out and stop re-rendering its map.
    // Gradually, because under thickening cloud the light spends a long time at this level.
    const shadow = MathUtils.smoothstep(useSun ? sunIrr : moonIrr * 20, 0.15, 0.6);
    this.sun.shadow.intensity = shadow;
    this.sun.shadow.autoUpdate = shadow > 0;
    U.sunDir.value.copy(dir);
    U.sunColor.value.copy(this.sun.color);
    U.sunIntensity.value = this.sun.intensity;

    // Fog colour from the horizon sky, greyed by cloud.
    let fr = 0;
    let fg = 0;
    let fb = 0;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      this.tmp.set(Math.cos(a), 0.04, Math.sin(a)).normalize();
      const r = sky.radiance(this.tmp, this.radiance);
      fr += r[0] / 4;
      fg += r[1] / 4;
      fb += r[2] / 4;
    }
    const lum = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
    const grey = Math.min(1, w.cloudCover * 0.8 + haze * 0.5);
    const night = 1 - MathUtils.smoothstep(sunElev, -10, 2);
    const nightFloor = 0.0012 + 0.002 * c.moonIllumination * moonUp;
    const mixc = (v: number, tint: number) => Math.max(v * (1 - grey) + lum * tint * grey * 0.85, nightFloor * tint * night);
    U.fogColor.value.setRGB(mixc(fr, 0.95) * dim, mixc(fg, 1.0) * dim, mixc(fb, 1.06) * dim);
    U.fogDensity.value = 0.00003 + 0.0002 * w.rain + 0.011 * Math.pow(w.fog, 2.2);

    // Exposure follows an estimate of scene light (sky + direct), with eye adaptation.
    const skyLum = sky.meanLuminance() + nightFloor * 0.5;
    const sinElev = Math.max(0.3, Math.sin((Math.max(sunElev, 0) * Math.PI) / 180));
    const direct = ((this.sun.intensity * 0.8) / Math.PI) * 0.25 * (useSun ? sinElev : 1);
    // Partial adaptation: darker scenes are brightened, but storms and dusk stay moody. Rain and
    // storm count for more daylight than they give: with the sun gone from under them the eye
    // would otherwise make up nearly all of it, and a storm would look like a bright grey day.
    // Lamplight counts too: at night a lit room or a floodlit deck sets the exposure, not the
    // dark sky.
    const gloom = 1 + 1.5 * w.rain + 0.25 * w.storminess;
    // Under a roof the eye adapts to the daylight that reaches it there.
    this.skySeen += (this.visibility.at(cameraPos) - this.skySeen) * Math.min(1, dt * 1.5);
    const shelter = Math.pow(0.12 + 0.88 * Math.min(1, this.skySeen / 0.65), 0.9);
    const sceneLight = (skyLum * 0.5 + direct) * gloom * shelter + lamps * LAMP_ADAPTATION + 0.0005;
    const target2 = Math.min(6, Math.max(0.05, 0.1 * Math.pow(10.6 / sceneLight, 0.78)));
    const k = Math.min(1, dt * 1.5);
    this.exposure = Math.exp(Math.log(this.exposure) + (Math.log(target2) - Math.log(this.exposure)) * k);
    U.exposure.value = this.exposure;
    // Matte white under this sky: the sky's own radiance plus the sun (or moon) on a surface
    // half turned towards it.
    const sunPart = (this.sun.intensity * 0.5) / Math.PI;
    U.ambient.value.setRGB(skyLum + sunPart * this.sun.color.r, skyLum + sunPart * this.sun.color.g, skyLum + sunPart * this.sun.color.b);

    U.nightLights.value = 1 - MathUtils.smoothstep(sunElev, -3, 6) * (1 - 0.5 * w.storminess * w.cloudCover);
    for (const light of this.windowLights) light.intensity = 1.5 * U.nightLights.value;

    // Lightning.
    this.flash = Math.max(0, this.flash - dt * 6);
    if (w.storminess > 0.4) {
      this.nextFlash -= dt * w.storminess;
      if (this.nextFlash <= 0) {
        this.flash = 1;
        this.nextFlash = 4 + Math.random() * 14;
        this.onLightning?.(0.8 + Math.random() * 5);
      }
    }
    const flicker = this.flash > 0 ? this.flash * (0.6 + 0.4 * Math.sin(this.flash * 40)) : 0;
    U.lightning.value = flicker * 0.02;

    this.updateEnvironment(c, w);
  }

  private updateEnvironment(c: Celestial, w: WeatherState) {
    const now = performance.now();
    const sunMoved = this.lastEnvSun.angleTo(this.sunVec) > 0.006;
    const cloudChanged = Math.abs(this.lastEnvCloud - w.cloudCover) > 0.03;
    if (!sunMoved && !cloudChanged && now - this.lastEnvTime < 15000 && this.envTarget) return;
    if (now - this.lastEnvTime < 500 && this.envTarget) return;
    this.lastEnvSun.copy(this.sunVec);
    this.lastEnvCloud = w.cloudCover;
    this.lastEnvTime = now;
    void c;
    const pos = this.tmp.copy(this.sky.position);
    this.sky.position.set(0, 0, 0);
    this.envScene.add(this.sky);
    this.envTarget = this.sky.withoutFlashes(() => this.pmrem.fromScene(this.envScene, 0, 0.1, 1000, {
      size: 256,
      renderTarget: this.envTarget,
    }));
    this.scene.add(this.sky);
    this.sky.position.copy(pos);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentNode ??= this.visibility.environment(this.envTarget.texture);
    this.scene.environmentIntensity = 1.25;
  }

  get environmentTexture() {
    return this.envTarget?.texture ?? null;
  }
}

export const NIGHT_COLOR = new Color(0x0b1220);
