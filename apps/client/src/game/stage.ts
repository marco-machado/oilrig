import { NeutralToneMapping, PerspectiveCamera, PointLight, Scene, Vector3, WebGPURenderer } from 'three/webgpu';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { DIMS, buildStaticWorld, getLayout } from '@oilrig/shared';
import { debugParams } from '../debug.ts';
import { Atmosphere } from '../env/atmosphere.ts';
import { loadSkyVisibility } from '../render/skyVisibility.ts';
import { SoundEngine } from '../env/audio.ts';
import { buildOcean } from '../env/ocean.ts';
import { buildRain } from '../env/rain.ts';
import { hideLoading, setLoading } from '../loading.ts';
import { Avatars } from '../net/avatars.ts';
import { Profiler, gpuTimingWanted } from '../perf.ts';
import { Controls } from '../player/controls.ts';
import { reportNoWebGPU } from '../refused.ts';
import { DynamicResolution } from '../render/dynamicResolution.ts';
import { lampLightAt } from '../render/localLight.ts';
import { QUALITY, isPhone, loadQualityName } from '../render/quality.ts';
import { StableClusteredLighting } from '../render/stableClusteredLighting.ts';
import { AtlasSunLightNode } from '../render/sunAtlas.ts';
import { loadSettings } from '../ui/ui.ts';
import { Doors } from '../world/doors.ts';
import { Drone } from '../world/drone.ts';
import { InteriorLight } from '../world/interiorLight.ts';
import { createMaterials } from '../world/materials.ts';
import { buildRig } from '../world/rig.ts';
import { Tender } from '../world/tender.ts';
import { showFatal } from '../ui/fatal.ts';

/** Sample offsets (m) around a point, for lamplight estimates. */
export const RING: Array<[number, number]> = [
  [2.5, 0],
  [-2.5, 0],
  [0, 2.5],
  [0, -2.5],
];

/** Everything that is built once and then only updated: the renderer, the scene and what stands in it. */
export type Stage = NonNullable<Awaited<ReturnType<typeof buildStage>>>;

/** Starts physics and WebGPU and builds the world; null (with a message in `app`) when WebGPU will not start. */
export async function buildStage(app: HTMLElement) {
  const dbg = debugParams();
  const settings = loadSettings(dbg.quality ?? loadQualityName());
  const off = dbg.off;
  const base = QUALITY[dbg.quality ?? settings.quality];
  // ?off= switches features off to measure their cost (see the performance overlay).
  const q = { ...base, ao: base.ao && !off.has('ao'), bloom: base.bloom && !off.has('bloom'), traa: base.traa && !off.has('traa'), ssr: base.ssr && !off.has('ssr') };
  const prof = new Profiler(gpuTimingWanted());

  await setLoading('Starting physics…', 0.12);
  const { default: RAPIER } = await import('@dimforge/rapier3d');
  await setLoading('Building the platform…', 0.25);
  const layout = getLayout();
  const sw = buildStaticWorld(RAPIER, layout);
  const visibility = await loadSkyVisibility();

  await setLoading('Starting WebGPU…', 0.35);
  const renderer = new WebGPURenderer({ antialias: false, powerPreference: 'high-performance', trackTimestamp: prof.gpuEnabled });
  // A phone has no graphics driver to update: what can change there is its system.
  const graphicsHelp = isPhone()
    ? 'The browser has WebGPU but could not start it on this device. Updating its system and browser may help; some phones’ graphics chips are not supported yet.'
    : 'Your browser couldn’t start WebGPU, which Oilrig needs to draw the world. Check that graphics acceleration is enabled and restart your browser. Updating the browser or graphics driver may also help.';
  // Without WebGPU three falls back to WebGL2, and `init()` fails only when that is missing too.
  const init = renderer.init().catch((err: unknown) => {
    void reportNoWebGPU();
    throw new Error(graphicsHelp, { cause: err });
  });
  const [avatars] = await Promise.all([Avatars.create(sw.stairs), init]);
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) {
    hideLoading();
    showFatal(app, 'WebGPU could not be initialised on this device.', graphicsHelp, true);
    void reportNoWebGPU();
    return null;
  }
  SunLight.registerNode(AtlasSunLightNode);
  renderer.lighting = new StableClusteredLighting();
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = !off.has('shadows');
  // Never more than 2 device pixels per CSS pixel: Ultra's supersampling on a Retina screen
  // would otherwise render 9× the pixels of the window.
  const basePixelRatio = Math.min(q.maxPixelRatio, Math.min(window.devicePixelRatio, 2) * q.pixelRatio);
  renderer.setPixelRatio(basePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  app.appendChild(renderer.domElement);
  prof.attach(renderer, q.name);
  // Fixed-camera captures and ?fixedres measure at the preset's full resolution.
  const fixedRes = !!dbg.camera || new URLSearchParams(location.search).has('fixedres');
  const dynRes = new DynamicResolution(renderer, basePixelRatio, settings.autoResolution && !fixedRes);

  const labels = new CSS2DRenderer();
  labels.setSize(window.innerWidth, window.innerHeight);
  Object.assign(labels.domElement.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '5' });
  document.body.appendChild(labels.domElement);

  const scene = new Scene();
  prof.watchLights(scene);
  const camera = new PerspectiveCamera(settings.fov, window.innerWidth / window.innerHeight, 0.1, 30000);
  scene.add(camera);

  await setLoading('Generating the world…', 0.45);
  // World.
  const materials = createMaterials();
  const rig = buildRig(layout, materials, off.has('grass') ? 0 : q.grassDensity);
  const { platform, props, lights, furniture } = rig;
  const doors = new Doors(layout, materials, sw);
  scene.add(...rig.groups, doors.group);
  const atmosphere = new Atmosphere(renderer, scene, { cloudLayers: q.cloudLayers, shadowMapSize: q.shadowMapSize, shadowDistance: q.shadowDistance, visibility });
  // The lit room seen from the terrace as a light: an aimed lamp every
  // 2 m, just outside the glass. Further apart they show as separate pools on the deck.
  const B = DIMS.BRIDGE;
  const bays: Array<[x: number, z: number, nx: number, nz: number]> = [];
  for (let x = B.x0 + 1; x < B.x1; x += 2) bays.push([x, B.z0 - 0.15, 0, -1], [x, B.z1 + 0.15, 0, 1]);
  for (let z = B.z0 + 1; z < B.z1; z += 2) bays.push([B.x0 - 0.15, z, -1, 0], [B.x1 + 0.15, z, 1, 0]);
  atmosphere.windowLights = bays.map(([x, z, nx, nz]) => {
    const light = new PointLight(0xffcf9a, 0, 9, 2);
    light.position.set(x, B.floor + 1.9, z);
    light.userData.aim = new Vector3(nx, -0.55, nz).normalize();
    light.userData.cone = 0.15;
    scene.add(light);
    return light;
  });
  const ocean = buildOcean(renderer, layout, q);
  if (!off.has('ocean')) scene.add(ocean.mesh);
  camera.far = Math.max(2000, Math.ceil(ocean.radius * 1.15));
  camera.updateProjectionMatrix();
  const rain = buildRain(q.rainDrops);
  if (!off.has('rain')) scene.add(rain.group);
  scene.add(avatars.group);
  const drone = new Drone();
  scene.add(drone.group, drone.spray.mesh);
  const tender = new Tender(renderer, ocean, layout.vessels[0], materials);
  scene.add(tender.group, tender.lines);
  // Every lamp in the world, for the exposure's adaptation to lamplight.
  const lamps: PointLight[] = [];
  scene.traverse((o) => {
    if ((o as PointLight).isPointLight) lamps.push(o as PointLight);
  });
  const lampProbe = new Vector3();
  /**
   * Lamplight on the floor around the camera (what the eye sees lit, not what shines into it),
   * on a ring as well as underfoot so walking under one lamp does not pump the exposure.
   */
  const lampsAround = (p: Vector3) => {
    let e = lampLightAt(lamps, lampProbe.set(p.x, p.y - 1.5, p.z));
    for (const [dx, dz] of RING) e += lampLightAt(lamps, lampProbe.set(p.x + dx, p.y - 1.5, p.z + dz));
    return e / (RING.length + 1);
  };
  // Hidden while probes bake: anything transmissive or refractive (it would need its own
  // framebuffer copies at probe resolution) plus dynamic clutter.
  const interior = new InteriorLight(renderer, scene, atmosphere.sky, [
    ocean.mesh,
    rain.group,
    avatars.group,
    props.group,
    rig.clutter,
    doors.group,
    platform.lift.group,
    ...rig.glass,
    drone.group,
    drone.spray.mesh,
    tender.group,
    tender.lines,
    ...furniture.flames,
  ]);
  const sound = new SoundEngine();
  sound.setVolume(settings.volume);
  atmosphere.onLightning = (delaySeconds) => sound.thunder(delaySeconds);
  doors.onMove = (def, seconds) => sound.slideDoor(def.id, def.center, seconds);

  // Player.
  const controls = new Controls(renderer.domElement);
  controls.settings.sensitivity = settings.sensitivity;
  controls.settings.invertY = settings.invertY;

  return {
    dbg,
    settings,
    off,
    q,
    prof,
    layout,
    sw,
    renderer,
    fixedRes,
    dynRes,
    labels,
    scene,
    camera,
    props,
    lights,
    doors,
    furniture,
    platform,
    atmosphere,
    ocean,
    rain,
    avatars,
    drone,
    tender,
    lamps,
    lampsAround,
    interior,
    sound,
    controls,
  };
}
