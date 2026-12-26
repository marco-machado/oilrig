// The page of particles.spec.ts: draws rain and spray alone, on black, and reads their light back
// as it is, before exposure and tone mapping. Also draws rain through the game's own pipeline.
import {
  BackSide, BoxGeometry, FloatType, type InstancedBufferAttribute, type Mesh, MeshBasicNodeMaterial, Mesh as SolidMesh, NearestFilter, NoToneMapping,
  Matrix4, type Object3D, PerspectiveCamera, RenderTarget, Scene, Vector3, WebGPURenderer,
} from 'three/webgpu';
import { uniform } from 'three/tsl';
import { createRain, createRotorSpray, type RainSite, rainUniforms } from '@oilrig/particle-effects';
import { createPipeline } from '../../apps/client/src/render/pipeline.ts';
import { QUALITY, type QualityName } from '../../apps/client/src/render/quality.ts';
import { U } from '../../apps/client/src/state.ts';

const SIZE = 256;
const renderer = new WebGPURenderer({ antialias: false });
const errors: string[] = [];
renderer.toneMapping = NoToneMapping;
renderer.setSize(SIZE, SIZE);
await renderer.init();
(renderer.backend as unknown as { device: GPUDevice }).device.addEventListener('uncapturederror', event => errors.push(event.error.message));

type Point = [number, number, number];
export interface Eye { at: Point; to: Point; fov?: number }

function cameraAt({ at, to, fov = 60 }: Eye) {
  const camera = new PerspectiveCamera(fov, 1, 0.05, 1000);
  camera.position.set(...at);
  camera.lookAt(...to);
  camera.updateMatrixWorld();
  return camera;
}

const makeTarget = () => new RenderTarget(SIZE, SIZE, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter });

/** Every pixel that has light: how much, and the way it looks (a unit vector). */
async function lit(target: RenderTarget, camera: PerspectiveCamera) {
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, SIZE, SIZE) as Float32Array;
  target.dispose();
  const found: Array<{ light: number; x: number; y: number; z: number }> = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    const light = pixels[i * 4 + 1];
    if (!(light > 1e-5)) continue;
    const { x, y, z } = new Vector3(((i % SIZE) + 0.5) / SIZE * 2 - 1, 1 - (Math.floor(i / SIZE) + 0.5) / SIZE * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    found.push({ light, x, y, z });
  }
  return found;
}

const sum = async (target: RenderTarget, camera: PerspectiveCamera) => (await lit(target, camera)).reduce((all, p) => all + p.light, 0);

async function look(what: Object3D, eye: Eye) {
  const scene = new Scene().add(what), camera = cameraAt(eye), target = makeTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  return lit(target, camera);
}

/** A heavy rain in white light, of the same drops every time. `only` leaves the other half of it out. */
function makeRain(drops: number, site: Partial<RainSite> = {}, only?: 'rain-streaks' | 'rain-splashes') {
  let state = 1;
  Math.random = () => (state = state * 48271 % 2147483647) / 2147483647;
  const inputs = rainUniforms();
  inputs.fogColor.value.set(1, 1, 1);
  inputs.rain.value = 1;
  const rain = createRain(drops, { covers: [], decks: [], dry: [], ...site }, inputs);
  for (const mesh of rain.group.children) mesh.visible = !only || mesh.name === only;
  return { ...rain, inputs };
}

/**
 * A single drop, whose streak starts at `at` for a camera at the origin's (0, 10, 0). It falls at
 * exactly the rain's own speed: the seeds of the others make them up to 15% slower or faster.
 */
function makeDrop(at: Point, site?: Partial<RainSite>) {
  const rain = makeRain(1, site, 'rain-streaks');
  const seed = (rain.group.getObjectByName('rain-streaks') as Mesh).geometry.getAttribute('aSeed') as InstancedBufferAttribute;
  const wrap = (v: number) => ((v % 1) + 1) % 1;
  seed.setXYZW(0, wrap(at[0] / 34), wrap(at[1] / 22), wrap(at[2] / 34), 0.5);
  return rain;
}

/** A dry box of `half` meters each way around `at`. */
const cabin = (at: Point, half: number) => ({ worldToVolume: new Matrix4().makeTranslation(...at).invert(), halfExtents: new Vector3(half, half, half) });

function makeSpray() {
  const spray = createRotorSpray(uniform(3));
  spray.strength.value = 1;
  spray.update();
  return spray;
}

/**
 * The light of a rain in the game's pipeline with its temporal anti-aliasing, as a share of the
 * light of the same drops at the same moments without it. Over several moments, because the
 * anti-aliasing moves the picture by parts of a pixel and a streak is hardly wider than one.
 */
async function kept(quality: QualityName, fps: number) {
  const rain = makeRain(20000);
  const camera = cameraAt({ at: [0, 10, 0], to: [0, 10, -1] });
  const scene = new Scene().add(rain.group, new SolidMesh(new BoxGeometry(90, 90, 90), new MeshBasicNodeMaterial({ color: 0, side: BackSide })));
  U.exposure.value = 1;
  const [smoothed, plain] = [true, false].map(traa => {
    const pipeline = createPipeline(renderer, scene, camera, { ...QUALITY[quality], traa }, rain);
    pipeline.outputColorTransform = false;
    return { pipeline, light: 0 };
  });
  const draw = (pipeline: typeof plain.pipeline) => {
    const target = makeTarget();
    renderer.setRenderTarget(target);
    pipeline.render();
    renderer.setRenderTarget(null);
    return target;
  };
  for (let i = 1; i <= 40; i++) {
    // Three draws a pass once per frame of the browser, however often it is asked to.
    await new Promise(requestAnimationFrame);
    rain.inputs.time.value += 1 / fps;
    rain.update();
    const target = draw(smoothed.pipeline);
    if (i <= 16 || i % 2) { target.dispose(); continue; }
    smoothed.light += await sum(target, camera);
    plain.light += await sum(draw(plain.pipeline), camera);
  }
  smoothed.pipeline.dispose();
  plain.pipeline.dispose();
  return { plain: plain.light, share: smoothed.light / plain.light };
}

const particlePage = { errors, look, makeRain, makeDrop, makeSpray, cabin, kept };
export type ParticlePage = typeof particlePage;
Object.assign(window, { particlePage });
