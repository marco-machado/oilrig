// The page of sky.spec.ts: draws the sky alone and reads its pixels back as they are, before
// exposure, tone mapping and anti-aliasing. Also gives the direction each pixel looks in.
import { BoxGeometry, FloatType, Mesh, MeshBasicNodeMaterial, NearestFilter, NoToneMapping, PerspectiveCamera, RenderTarget, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import { cameraPosition, normalize, positionWorld } from 'three/tsl';
import { OceanSky } from '@oilrig/sky';
import { WEATHER_KINDS, weatherOf } from '@oilrig/shared';

export interface View { dir: Vector3; fov: number; size: number }

const renderer = new WebGPURenderer({ antialias: false });
renderer.toneMapping = NoToneMapping;
await renderer.init();

const sky = new OceanSky();
sky.scale.setScalar(50);
const scene = new Scene();
scene.add(sky);
const box = new Mesh(new BoxGeometry(50, 50, 50), new MeshBasicNodeMaterial());
box.material.side = sky.material.side;
// Moved up by 2, because a color is not meant to be negative.
box.material.colorNode = normalize(positionWorld.sub(cameraPosition)).add(2);
const directions = new Scene();
directions.add(box);

async function draw(what: Scene, { dir, fov, size }: View) {
  const target = new RenderTarget(size, size, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  const camera = new PerspectiveCamera(fov, 1, 0.05, 1000);
  if (Math.abs(dir.y) > 0.99) camera.up.set(0, 0, -1);
  camera.lookAt(dir);
  camera.updateMatrixWorld();
  renderer.setRenderTarget(target);
  renderer.render(what, camera);
  renderer.setRenderTarget(null);
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size) as Float32Array;
  target.dispose();
  return pixels;
}

/** Every pixel of a view: its color, its luminance, where it looks, and the solid angle it takes. */
async function look(view: View) {
  const color = await draw(scene, view);
  const where = await draw(directions, view);
  const forward = view.dir.clone().normalize();
  const cell = (2 * Math.tan((view.fov * Math.PI) / 360) / view.size) ** 2;
  return Array.from({ length: view.size ** 2 }, (_, i) => {
    const rgb = [color[i * 4], color[i * 4 + 1], color[i * 4 + 2]];
    const dir = new Vector3(where[i * 4] - 2, where[i * 4 + 1] - 2, where[i * 4 + 2] - 2);
    return { rgb, light: 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2], dir, solid: cell * dir.dot(forward) ** 3 };
  });
}

/** The five sides of a cube around the eye that see the sky. */
const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map(d => new Vector3(...d));
async function around(size: number) {
  const pixels = [];
  for (const dir of SIDES) pixels.push(...await look({ dir, fov: 90, size }));
  return pixels.filter(p => p.dir.y > 0);
}

/** Toward a height and an azimuth in degrees. */
function toward(height: number, azimuth: number) {
  const h = (height * Math.PI) / 180, a = (azimuth * Math.PI) / 180;
  return new Vector3(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h));
}

/** The weather as the game gives it to the sky (env/atmosphere.ts), with the moon down unless placed. */
function set(kind: (typeof WEATHER_KINDS)[number] | 'open', sun: Vector3, moon = new Vector3(0, -1, 0)) {
  const w = weatherOf(kind === 'open' ? 'clear' : kind, 90);
  const cloudCover = kind === 'open' ? 0 : w.cloudCover;
  sky.moonPosition.value.copy(moon);
  sky.moonIllumination.value = 1;
  return sky.setWeather(0, sun, { cloudCover, cloudDensity: w.cloudDensity, storm: w.storminess, haze: kind === 'open' ? 0 : Math.min(1, w.fog * 0.95 + w.rain * 0.35), windSpeed: w.windSpeed });
}

const page = { sky, look, around, toward, set, Vector3, WEATHER_KINDS };
export type SkyPage = typeof page;
Object.assign(window, { skyPage: page });
