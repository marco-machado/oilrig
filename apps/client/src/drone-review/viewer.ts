import {
  ClippingGroup, Euler, MathUtils, NeutralToneMapping, PerspectiveCamera,
  Plane, Vector3, WebGPURenderer,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { DIMS, seatPosition, type DronePose } from '@oilrig/shared';
import { brandMark } from '../ui/components/icons.ts';
import { createPipeline } from '../render/pipeline.ts';
import { QUALITY } from '../render/quality.ts';
import { U } from '../state.ts';
import { Drone, droneArmGeometry } from '../world/drone.ts';
import { createOriginalCabin } from './originalCabin.ts';
import { helipadStage, studioStage, type ReviewStage } from './stages.ts';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const views = ['aircraft', 'cabin', 'pilot', 'seating', 'cutaway'] as const;
type View = typeof views[number];
type Environment = 'helipad' | 'studio';
const isFile = location.protocol === 'file:';
const params = new URLSearchParams(isFile ? location.hash.slice(1) : location.search);
const D = DIMS.DRONE;
const pad = new Vector3(...D.pad);
const yaw = MathUtils.degToRad(40);
const vertical = new Vector3(0, 1, 0);
const world = (local: Vector3) => local.applyAxisAngle(vertical, yaw).add(pad);

$('#mark').append(brandMark(30));
$('#rotors').innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M10.9 9.9C7.4 6.3 8 3.6 9.5 3.1c2.4-.9 4.2 3.8 3.2 6.6m1.7 1.6c4.8-1.4 6.9.3 6.6 1.9-.5 2.5-5.4 1.9-7.3-.4m-2.2 1c-1.3 4.9-3.9 5.9-5.1 4.8-1.8-1.7 1.2-5.6 4-6.1"/></svg>';
$('#reset').innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4.5 10a7.5 7.5 0 1 1 .5 6M4 4.7v5.8h5.8"/></svg>';

const reference = $<HTMLDialogElement>('#reference');
$('#reference-open').onclick = () => {
  $<HTMLImageElement>('#reference-image').src = new URL('./reference.png', import.meta.url).href;
  reference.showModal();
};
reference.addEventListener('click', e => {
  if (e.target === reference) reference.close();
});

/** Fit the real duct rims and skids at this lens and aspect, including in portrait. */
function aircraftDistance(camera: PerspectiveCamera, center: Vector3, direction: Vector3) {
  const right = new Vector3().crossVectors(vertical, direction).normalize();
  const up = new Vector3().crossVectors(direction, right);
  const tanY = Math.tan(MathUtils.degToRad(camera.fov / 2));
  const tanX = tanY * camera.aspect;
  const p = new Vector3();
  let distance = 0;
  const include = (x: number, y: number, z: number) => {
    p.set(x, y, z).sub(center);
    distance = Math.max(distance, p.dot(direction) + Math.max(Math.abs(p.dot(right)) / tanX, Math.abs(p.dot(up)) / tanY) * 1.13);
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    for (let i = 0; i < 48; i++) {
      const t = i * Math.PI / 24;
      const x = sx * D.armX + (D.ductRadius + 0.20) * Math.cos(t);
      const z = sz * D.armZ + (D.ductRadius + 0.20) * Math.sin(t);
      include(x, D.ductY - 0.24, z);
      include(x, D.ductY + 0.23, z);
    }
    include(sx * 1.1, 0, sz * 2.18);
  }
  return distance;
}

async function boot() {
  const stage = $('#stage');
  const status = $('.loading');
  const renderer = new WebGPURenderer({ antialias: true, powerPreference: 'high-performance' });
  await renderer.init();
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(max-width: 770px)').matches ? 1.5 : 2));
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Drone view. Drag to rotate, scroll to zoom. R resets the camera.');
  stage.prepend(canvas);
  SunLight.registerNode(SunLightNode);
  const gpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const selector = $<HTMLSelectElement>('#environment');
  if (!gpu) {
    selector.options[0].disabled = true;
    selector.options[0].textContent = 'Helipad (WebGPU)';
  }

  const drone = new Drone();
  const pearl = drone.cabin;
  const gameArms = drone.rotorArms.geometry;
  const original = createOriginalCabin();
  const stockArms = droneArmGeometry();
  const clipped = new ClippingGroup();
  clipped.clippingPlanes = [new Plane(new Vector3(0, -1, 0), pad.y + 1.48)];
  clipped.clipShadows = true;
  clipped.add(drone.airframe);
  const stockRoof = new ClippingGroup();
  stockRoof.clippingPlanes = [new Plane(new Vector3(0, -1, 0), pad.y + 2.055)];
  stockRoof.clipShadows = true;
  stockRoof.add(original);
  drone.group.add(clipped, stockRoof);
  const pose: DronePose = {
    visible: true, position: D.pad, velocity: [0, 0, 0], yaw, pitch: 0, roll: 0, rotor: 0, altitude: 0,
  };
  drone.update(pose, 1, pad.y, true);
  const camera = new PerspectiveCamera(37, 1, 0.015, 4000);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = false;
  orbit.enablePan = true;
  orbit.rotateSpeed = 0.72;
  const scenes: Partial<Record<Environment, ReviewStage>> = {};
  let pipeline: ReturnType<typeof createPipeline> | undefined;
  let environment: Environment = params.get('environment') === 'studio' || !gpu ? 'studio' : 'helipad';
  let view: View = views.find(item => params.get('view') === item) ?? 'aircraft';
  let design = params.get('design') === 'original' ? 'original' : 'pearl';
  let running = false;
  let manual = false;
  let shadowDirty = true;
  orbit.addEventListener('change', () => { shadowDirty = true; });
  let inside = false;
  const look = new Euler(0, 0, 0, 'YXZ');

  function syncURL() {
    const url = new URL(location.href);
    const state = isFile ? new URLSearchParams(url.hash.slice(1)) : url.searchParams;
    state.set('view', view);
    state.set('design', design);
    state.set('environment', environment);
    if (isFile) url.hash = state.toString();
    history.replaceState(null, '', url);
  }

  function setDesign(value: string) {
    shadowDirty = true;
    design = value;
    original.visible = value === 'original';
    pearl.group.visible = !original.visible;
    drone.rotorArms.geometry = original.visible ? stockArms : gameArms;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-design]')) {
      button.setAttribute('aria-pressed', String(button.dataset.design === value));
    }
    syncURL();
  }

  function setEnvironment(value: Environment) {
    shadowDirty = true;
    environment = value;
    const scene = scenes[value] ??= value === 'helipad' ? helipadStage(renderer) : studioStage(renderer);
    scene.scene.add(drone.group);
    if (gpu) {
      pipeline ??= createPipeline(renderer, scene.scene, camera, { ...QUALITY.medium, ssr: false, bloom: false });
      pipeline.scenePass.scene = scene.scene;
      pipeline.scenePass.options.samples = 0;
    }
    selector.value = value;
    syncURL();
  }

  function setView(value: View) {
    view = value;
    manual = false;
    shadowDirty = true;
    inside = view === 'cabin' || view === 'pilot' || view === 'seating';
    orbit.enabled = !inside;
    clipped.enabled = stockRoof.enabled = view === 'cutaway';
    pearl.canopy.visible = !clipped.enabled;
    camera.near = inside ? 0.012 : 0.06;
    if (inside) {
      const cabin = view === 'cabin';
      const pilot = view === 'pilot';
      camera.fov = pilot ? 72 : cabin ? 61 : 74;
      if (!pilot && camera.aspect < 1) {
        const portraitLens = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(35)) / camera.aspect));
        camera.fov = Math.min(100, Math.max(camera.fov, portraitLens));
      }
      if (pilot) {
        camera.position.fromArray(seatPosition(pose, 0, D.seatedEye));
        camera.quaternion.setFromEuler(look.set(D.boardingPitch, pose.yaw, 0, 'YXZ'));
      } else {
        const eye = cabin ? new Vector3(-0.34, 2.24, camera.aspect < 0.9 ? 0.17 : -0.14) : new Vector3(0.025, 2.08, -1.67);
        camera.position.copy(world(eye));
        camera.lookAt(world(cabin ? new Vector3(0.085, 1.30, -1.27) : new Vector3(0, 1.49, 0.35)));
      }
      look.setFromQuaternion(camera.quaternion, 'YXZ');
    } else {
      camera.fov = view === 'aircraft' ? 35 : 37;
      const target = view === 'aircraft' ? new Vector3(0, 1.85, 0) : new Vector3(0, 1.26, -0.04);
      const dir = (view === 'aircraft' ? new Vector3(-0.33, 0.30, -1) : new Vector3(-0.32, 1.98, 0.82)).normalize();
      const distance = view === 'aircraft' ? aircraftDistance(camera, target, dir) : 7.45 / Math.min(1, camera.aspect * 0.91);
      camera.position.copy(world(target.clone().addScaledVector(dir, distance)));
      orbit.target.copy(world(target));
      orbit.minDistance = view === 'aircraft' ? 1.2 : 0.85;
      orbit.maxDistance = Math.max(distance * 2.5, 26);
      orbit.maxPolarAngle = environment === 'studio' ? Math.PI : Math.PI * 0.495;
      orbit.update();
    }
    camera.updateProjectionMatrix();
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.view === value));
    }
    syncURL();
  }

  const resize = () => {
    shadowDirty = true;
    const { width, height } = stage.getBoundingClientRect();
    renderer.setSize(Math.max(1, width), Math.max(1, height), false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    if (!manual) setView(view);
  };
  new ResizeObserver(resize).observe(stage);
  orbit.addEventListener('start', () => { manual = true; });
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-design]')) b.onclick = () => setDesign(b.dataset.design!);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-view]')) b.onclick = () => setView(b.dataset.view as View);
  selector.onchange = () => {
    setEnvironment(selector.value as Environment);
    orbit.maxPolarAngle = environment === 'studio' ? Math.PI : Math.PI * 0.495;
    if (orbit.enabled) orbit.update();
  };
  $('#reset').onclick = () => setView(view);
  const rotorButton = $('#rotors');
  rotorButton.onclick = () => {
    running = !running;
    rotorButton.setAttribute('aria-pressed', String(running));
    rotorButton.setAttribute('aria-label', running ? 'Stop rotors' : 'Run rotors');
    rotorButton.title = running ? 'Stop rotors' : 'Run rotors';
  };

  // In the enclosed cabin the eye is fixed. Turning the lens cannot orbit it through the wall.
  const pointers = new Map<number, { x: number; y: number }>();
  const pointerDistance = () => {
    const [a, b] = pointers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const lens = (fov: number) => {
    shadowDirty = true;
    camera.fov = MathUtils.clamp(fov, 33, 100);
    camera.updateProjectionMatrix();
  };
  canvas.addEventListener('pointerdown', e => {
    if (!inside) return;
    manual = true;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener('pointermove', e => {
    const last = pointers.get(e.pointerId);
    if (!last || !inside) return;
    const spread = pointers.size === 2 ? pointerDistance() : 0;
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    last.x = e.clientX; last.y = e.clientY;
    if (spread) lens(camera.fov * spread / Math.max(1, pointerDistance()));
    else {
      shadowDirty = true;
      look.y += dx * 0.0027;
      look.x = MathUtils.clamp(look.x + dy * 0.0027, -1.42, 1.42);
      camera.quaternion.setFromEuler(look);
    }
  });
  canvas.addEventListener('lostpointercapture', e => pointers.delete(e.pointerId));
  canvas.addEventListener('wheel', e => {
    if (!inside) return;
    e.preventDefault();
    manual = true;
    lens(camera.fov + e.deltaY * 0.035);
  }, { passive: false });
  window.addEventListener('keydown', e => {
    if (reference.open || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLSelectElement) return;
    if (e.key.toLowerCase() === 'r') setView(view);
    if (e.key >= '1' && e.key <= '5') setView(views[Number(e.key) - 1]);
  });

  setEnvironment(environment);
  setDesign(design);
  resize();
  let time = 0, last = performance.now();
  const render = () => {
    const now = performance.now();
    const dt = Math.min(0.080, (now - last) / 1000);
    last = now;
    time += dt;
    U.time.value = time;
    const active = scenes[environment]!;
    active.update(dt, time, camera.position, shadowDirty || running || pose.rotor > 0);
    shadowDirty = false;
    pose.rotor = MathUtils.damp(pose.rotor, running ? 0.55 : 0, 2.6, dt);
    if (!running && pose.rotor < 0.001) pose.rotor = 0;
    drone.update(pose, dt, pad.y, true);
    if (pipeline) pipeline.render();
    else {
      renderer.toneMappingExposure = U.exposure.value;
      renderer.render(active.scene, camera);
    }
    if (!status.hidden) {
      status.hidden = true;
      stage.dataset.ready = 'true';
    }
  };
  if (import.meta.env.DEV && params.has('inspect')) {
    Object.assign(window, { __droneReview: { renderer, camera, drone, pearl, original, clipped, orbit, scenes, pose } });
  }
  renderer.setAnimationLoop(render);
}

void boot().catch((error: unknown) => {
  $('.loading').textContent = 'The 3D viewer could not start. Open this page in a browser with hardware graphics enabled.';
  console.error('Drone review', error);
});
