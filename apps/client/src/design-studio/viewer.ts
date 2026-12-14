import {
  Euler, MathUtils, NeutralToneMapping, PerspectiveCamera,
  WebGPURenderer,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { defaults, parseValue, type Values } from './parameters.ts';
import { modelTools } from './tools.ts';
import { DIMS } from '@oilrig/shared';
import { fleet } from '@oilrig/shared/layout/aircraft.ts';
import { preset, readPreset, type Definition, type Part } from '@marco.machado/model-api';
import { catalog } from './catalog.ts';
import type { StudioInputs, StudioModel } from './model.ts';
import { brandMark } from '../ui/components/icons.ts';
import { createPipeline } from '../render/pipeline.ts';
import { QUALITY } from '../render/quality.ts';
import { U } from '../state.ts';
import { helipadStage, studioStage, type ReviewStage } from './stages.ts';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
type Environment = 'helipad' | 'studio';
const isFile = location.protocol === 'file:';
const params = new URLSearchParams(isFile ? location.hash.slice(1) : location.search);
$('#mark').append(brandMark(30));
$('#rotors').innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M10.9 9.9C7.4 6.3 8 3.6 9.5 3.1c2.4-.9 4.2 3.8 3.2 6.6m1.7 1.6c4.8-1.4 6.9.3 6.6 1.9-.5 2.5-5.4 1.9-7.3-.4m-2.2 1c-1.3 4.9-3.9 5.9-5.1 4.8-1.8-1.7 1.2-5.6 4-6.1"/></svg>';
$('#reset').innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4.5 10a7.5 7.5 0 1 1 .5 6M4 4.7v5.8h5.8"/></svg>';

const reference = $<HTMLDialogElement>('#reference');
reference.addEventListener('click', e => {
  if (e.target === reference) reference.close();
});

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
  stage.prepend(canvas);
  SunLight.registerNode(SunLightNode);
  const gpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const selector = $<HTMLSelectElement>('#environment');
  if (!gpu) {
    selector.options[0].disabled = true;
    selector.options[0].textContent = 'Helipad (WebGPU)';
  }

  const instances = new Map<string, StudioModel>();
  const inspect = {};
  let entry = catalog.find(item => item.id === (params.get('model') ?? params.get('vehicle'))) ?? catalog[0];
  let model: StudioModel;
  const camera = new PerspectiveCamera(37, 1, 0.015, 4000);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = false;
  orbit.enablePan = true;
  orbit.rotateSpeed = 0.72;
  const scenes: Partial<Record<Environment, ReviewStage>> = {};
  let pipeline: ReturnType<typeof createPipeline> | undefined;
  let environment: Environment = params.get('environment') === 'studio' || !gpu ? 'studio' : 'helipad';
  let view = params.get('view') ?? entry.views[0];
  const settings = new Map<string, Values>();
  const layouts = new Map<string, Part[]>();
  function definition(item: typeof entry, instance: StudioModel): Definition {
    return fleet.list().find(d => d.id === item.id) ?? { id: item.id, version: '0.1.0', parameters: instance.parameters };
  }
  let values: Values = {};
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const motion = { time: 0, travelTime: 0, movement: 0 };
  const inputs: StudioInputs = {
    motion, rotorRpm: 0, params: values,
    night: params.get('time') === 'night',
    exposure: U.exposure.value,
  };
  const rotorButton = $('#rotors');
  const playback = $('#playback');
  function syncMotion() {
    playback.textContent = paused ? 'Play' : 'Pause';
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-motion]')) {
      button.setAttribute('aria-pressed', String(values.movement === (button.dataset.motion === 'move' ? 1 : 0)));
    }
  }
  playback.onclick = () => {
    paused = !paused;
    syncMotion();
  };
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-motion]')) {
    button.onclick = () => {
      values.movement = button.dataset.motion === 'move' ? 1 : 0;
      paused = false;
      parametersChanged('movement');
    };
  }
  syncMotion();
  let manual = false;
  let shadowDirty = true;
  orbit.addEventListener('change', () => { shadowDirty = true; });
  let inside = false;
  const look = new Euler(0, 0, 0, 'YXZ');
  const image = $<HTMLImageElement>('#reference-image');
  $('#reference-open').onclick = () => {
    const ref = model.reference?.(view);
    if (!ref) return;
    image.src = ref.src;
    image.alt = ref.title;
    $('#reference-title').textContent = ref.title;
    reference.showModal();
  };

  let pendingURL = 0;
  function syncURL() {
    clearTimeout(pendingURL);
    const url = new URL(location.href);
    const state = isFile ? new URLSearchParams(url.hash.slice(1)) : url.searchParams;
    state.set('view', view);
    state.set('model', entry.id);
    state.delete('vehicle');
    for (const key of [...state.keys()]) {
      if (key.startsWith('p.') || ['design', 'motion', 'tilt'].includes(key)) state.delete(key);
    }
    for (const [key, field] of Object.entries(model?.parameters ?? {})) {
      if (model.glb || values[key] === field.initial) continue;
      if (key === 'movement' && values[key] === 1) state.set('motion', 'move');
      else if (key === 'tilt' && values[key] === 30) state.set('tilt', 'forward');
      else if (key === 'design') state.set('design', String(values.design));
      else state.set('p.' + key, String(values[key]));
    }
    state.set('environment', environment);
    if (inputs.night) state.set('time', 'night');
    else state.delete('time');
    if (isFile) url.hash = state.toString();
    if (url.href !== location.href) history.replaceState(null, '', url);
  }

  function setTime(dark: boolean) {
    inputs.night = dark;
    shadowDirty = true;
    document.documentElement.classList.toggle('night', dark);
    $('meta[name="theme-color"]').setAttribute('content', dark ? '#101924' : '#f5f4ef');
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-time]')) {
      button.setAttribute('aria-pressed', String((button.dataset.time === 'night') === dark));
    }
    syncURL();
  }

  function selectModel(item: typeof entry) {
    if (model) model.group.visible = false;
    const first = !model;
    entry = item;
    model = instances.get(item.id) ?? item.create();
    instances.set(item.id, model);
    values = settings.get(item.id) ?? defaults(model.parameters);
    if (first) {
      if (params.get('design') === 'original' && 'design' in values) values.design = 'original';
      if (params.get('tilt') === 'forward' && 'tilt' in values) values.tilt = 30;
      if (params.get('motion') === 'move' && 'movement' in values) values.movement = 1;
      for (const [key, field] of Object.entries(model.parameters)) {
        const raw = params.get('p.' + key);
        if (raw !== null) values[key] = parseValue(field, raw);
      }
    }
    settings.set(item.id, values);
    inputs.params = values;
    inputs.rotorRpm = Number(values.rotorRpm ?? 0);
    motion.movement = Number(values.movement ?? 0);
    const spec = definition(item, model);
    const parts = layouts.get(item.id) ?? preset(spec).parts;
    layouts.set(item.id, parts);
    model.setLayout?.(parts);
    tools.select(entry, model, values, spec, parts);
    Object.assign(inspect, model.inspect);
    model.group.visible = true;
    scenes[environment]!.scene.add(model.group);
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-model]')) {
      button.setAttribute('aria-pressed', String(button.dataset.model === item.id));
    }
    $('#cabins').hidden = !model.parameters.design;
    $('#nacelles').hidden = !model.parameters.tilt;
    $('#motion').hidden = !model.parameters.movement;
    $('#rotors').hidden = !model.parameters.rotorRpm;
    $('#reference-open').hidden = !model.reference;
    $('h1').textContent = item.title;
    $('.registration').textContent = item.id === DIMS.DRONE.model ? 'IN GAME · TWO SEATS'
      : item.id === 'manta' ? 'MANTA · TWO SEATS' : item.code;
    document.title = (item.shortTitle ?? item.label) + ' · Oilrig Design Studio';
    stage.setAttribute('aria-label', 'Interactive ' + item.label + ' model');
    canvas.setAttribute('aria-label', item.label + ' view. Drag to rotate, scroll to zoom. R resets the camera.');
    $('nav').replaceChildren(...item.views.map(id => {
      const button = document.createElement('button');
      button.textContent = id[0].toUpperCase() + id.slice(1);
      button.dataset.view = id;
      button.onclick = () => setView(id);
      return button;
    }));
    applyControls();
    setView(item.views.includes(view) ? view : item.fallback?.[view] ?? item.views[0]);
  }

  function applyControls() {
    // Framing can depend on the new silhouette, even when playback is paused.
    model.update?.(0, inputs);
    tools.refresh();
    syncMotion();
    const running = Number(values.rotorRpm) > 0;
    rotorButton.setAttribute('aria-pressed', String(running));
    rotorButton.title = running ? 'Stop rotors' : 'Run rotors';
    rotorButton.setAttribute('aria-label', rotorButton.title);
    shadowDirty = true;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-tilt]')) {
      button.setAttribute('aria-pressed', String(values.tilt === (button.dataset.tilt === 'forward' ? 30 : 0)));
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-design]')) {
      button.setAttribute('aria-pressed', String(button.dataset.design === values.design));
    }
  }

  function setEnvironment(value: Environment) {
    shadowDirty = true;
    environment = value;
    const scene = scenes[value] ??= value === 'helipad' ? helipadStage(renderer) : studioStage(renderer);
    if (model) scene.scene.add(model.group);
    if (gpu) {
      pipeline ??= createPipeline(renderer, scene.scene, camera, { ...QUALITY.medium, ssr: false, bloom: false });
      pipeline.scenePass.scene = scene.scene;
      pipeline.scenePass.options.samples = 0;
    }
    selector.value = value;
    syncURL();
  }

  function setView(value: string, updateURL = true) {
    view = value;
    manual = false;
    shadowDirty = true;
    const target = model.frame(view, camera);
    inside = !target;
    orbit.enabled = !inside;
    camera.near = inside ? 0.012 : 0.06;
    if (!target) {
      look.setFromQuaternion(camera.quaternion, 'YXZ');
    } else {
      orbit.target.copy(target);
      orbit.minDistance = view === entry.views[0] ? 1.2 : 0.85;
      orbit.maxDistance = Math.max(camera.position.distanceTo(target) * 2.5, 26);
      orbit.maxPolarAngle = environment === 'studio' ? Math.PI : Math.PI * 0.495;
      orbit.update();
    }
    camera.updateProjectionMatrix();
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.view === value));
    }
    if (updateURL) syncURL();
  }

  const resize = () => {
    shadowDirty = true;
    const { width, height } = canvas.getBoundingClientRect();
    renderer.setSize(Math.max(1, width), Math.max(1, height), false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    if (!manual) setView(view, false);
  };
  new ResizeObserver(resize).observe(canvas);
  orbit.addEventListener('start', () => { manual = true; });
  for (const item of catalog) {
    const button = document.createElement('button');
    button.dataset.model = item.id;
    button.textContent = item.label;
    button.onclick = () => selectModel(item);
    $('#models').append(button);
  }
  function parametersChanged(key: string) {
    if (key === 'layout' || key === 'reset') model.setLayout?.(layouts.get(entry.id)!);
    if (key === 'movement') paused = false;
    if (paused || key === 'reset') motion.movement = Number(values.movement ?? 0);
    applyControls();
    if (!manual && ['tilt', 'length', 'layout', 'reset'].includes(key)) setView(view, false);
    // Dragging a slider can exceed browser limits on history.replaceState.
    if (document.activeElement?.matches('#fields input[type="range"], #fields input[type="color"]')) {
      clearTimeout(pendingURL);
      pendingURL = window.setTimeout(syncURL, 120);
    } else syncURL();
  }
  $('#fields').addEventListener('change', syncURL);
  function clearImport() {
    instances.get('imported')?.dispose?.();
    instances.delete('imported');
    settings.delete('imported');
    layouts.delete('imported');
    document.querySelector('[data-model="imported"]')?.remove();
  }
  const tools = modelTools(item => {
    clearImport();
    const button = document.createElement('button');
    button.textContent = item.label;
    button.dataset.model = item.id;
    button.onclick = () => selectModel(item);
    $('#models').prepend(button);
    selectModel(item);
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, input => {
    const item = catalog.find(m => m.id === input?.model);
    if (!item) throw new Error('This preset requires a model outside this catalog.');
    const instance = instances.get(item.id) ?? item.create();
    instances.set(item.id, instance);
    const data = readPreset(definition(item, instance), input);
    settings.set(item.id, data.parameters);
    layouts.set(item.id, data.parts);
    selectModel(item);
  }, parametersChanged);
  $('#remove-glb').onclick = () => {
    clearImport();
    selectModel(catalog[0]);
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-design]')) b.onclick = () => {
    values.design = b.dataset.design!;
    parametersChanged('design');
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-tilt]')) b.onclick = () => {
    values.tilt = b.dataset.tilt === 'forward' ? 30 : 0;
    parametersChanged('tilt');
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-time]')) b.onclick = () => setTime(b.dataset.time === 'night');
  selector.onchange = () => {
    setEnvironment(selector.value as Environment);
    orbit.maxPolarAngle = environment === 'studio' ? Math.PI : Math.PI * 0.495;
    if (orbit.enabled) orbit.update();
  };
  $('#reset').onclick = () => setView(view);
  rotorButton.onclick = () => {
    const field = model.parameters.rotorRpm;
    if (field.type !== 'range') return;
    values.rotorRpm = values.rotorRpm ? 0 : Math.round(0.55 * field.max);
    parametersChanged('rotorRpm');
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
      look.y -= dx * 0.0027;
      look.x = MathUtils.clamp(look.x - dy * 0.0027, -1.42, 1.42);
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
    if (reference.open || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.key.toLowerCase() === 'r') setView(view);
    const shortcuts = entry.views;
    const shortcut = shortcuts[Number(e.key) - 1];
    if (shortcut) setView(shortcut);
  });

  setTime(inputs.night);
  setEnvironment(environment);
  selectModel(entry);
  resize();
  let time = 0, last = performance.now();
  const render = () => {
    const now = performance.now();
    const dt = Math.min(0.080, (now - last) / 1000);
    last = now;
    time += dt;
    U.time.value = time;
    const active = scenes[environment]!;
    if (model.parameters.movement && !paused) {
      const elapsed = dt * Number(values.rate);
      motion.time += elapsed;
      motion.movement = MathUtils.damp(motion.movement, Number(values.movement), 7, dt);
      motion.travelTime += elapsed * motion.movement;
      shadowDirty = true;
    }
    const rpm = Number(values.rotorRpm ?? 0);
    active.update(dt, time, camera.position, shadowDirty || rpm > 0 || inputs.rotorRpm > 0 || !!values.playing, inputs.night);
    shadowDirty = false;
    inputs.rotorRpm = MathUtils.damp(inputs.rotorRpm, rpm, 2.6, dt);
    if (Math.abs(inputs.rotorRpm - rpm) < 0.3) inputs.rotorRpm = rpm;
    inputs.exposure = U.exposure.value;
    if (!model.parameters.movement || !paused) model.update?.(dt, inputs);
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
    Object.assign(window, { __designStudio: Object.assign(inspect, { renderer, camera, orbit, scenes }) });
  }
  renderer.setAnimationLoop(render);
}

void boot().catch((error: unknown) => {
  $('.loading').textContent = 'Design Studio could not start. Open this page in a browser with hardware graphics enabled.';
  console.error('Design Studio', error);
});
