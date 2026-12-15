import {
  Box3, DirectionalLight, Group, HemisphereLight, NeutralToneMapping, PMREMGenerator, PerspectiveCamera, Scene,
  Vector3, WebGPURenderer,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { Model } from '@marco.machado/model-api';
import { parameterForm, type Parameters, type Values } from './parameters.ts';

export type Instance = Model<Values>;
type Surface = {
  viewport: HTMLElement;
  fields: HTMLElement;
  reset: HTMLButtonElement;
  onChange?(key: string): void;
};

export async function mount(model: Instance, schema: Parameters, values: Values, surface?: Surface) {
  const scene = new Scene();
  const renderer = new WebGPURenderer({ antialias: true, alpha: true });
  const teardown: (() => void)[] = [];
  function dispose() {
    for (const undo of teardown.splice(0).reverse()) undo();
  }
  try {
    await renderer.init();
    teardown.push(() => renderer.dispose());
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.toneMapping = NeutralToneMapping;
    renderer.toneMappingExposure = 0.8;
    const canvas = renderer.domElement;
    const viewport = surface?.viewport ?? document.body;
    viewport.prepend(canvas);
    teardown.push(() => { canvas.remove(); delete viewport.dataset.ready; });
    const camera = new PerspectiveCamera(32, 1, 0.01, 1000);
    const orbit = new OrbitControls(camera, canvas);
    teardown.push(() => orbit.dispose());
    const key = new DirectionalLight(0xfff0df, 2.6);
    key.position.set(-4, 7, -3);
    const rim = new DirectionalLight(0xc8e4ff, 1.5);
    rim.position.set(4, 4, 5);
    const root = new Group();
    root.add(model.group);
    teardown.push(() => root.remove(model.group));
    scene.add(root, key, rim, new HemisphereLight(0xe6f1ff, 0xffebd4, 1.5));
    const room = new RoomEnvironment();
    const generator = new PMREMGenerator(renderer);
    const environment = generator.fromScene(room, 0.035);
    teardown.push(() => environment.dispose());
    scene.environment = environment.texture;
    room.dispose();
    generator.dispose();
    const fit = () => {
      // Measure the silhouette in the camera's axes, including off-centre imported models.
      const direction = new Vector3(-0.75, 0.55, schema.rotorRpm ? -1 : 1).normalize();
      camera.position.copy(direction);
      camera.lookAt(0, 0, 0);
      root.quaternion.copy(camera.quaternion).invert();
      const bounds = new Box3().setFromObject(root, true);
      root.quaternion.identity();
      const size = bounds.getSize(new Vector3());
      const span = Math.max(size.y / 0.73, size.x / (0.86 * camera.aspect));
      const distance = Math.max(0.01, size.z / 2 + span / (2 * Math.tan(camera.fov * Math.PI / 360)));
      bounds.getCenter(orbit.target).applyQuaternion(camera.quaternion);
      camera.near = distance / 3000;
      camera.far = distance * 100;
      camera.position.copy(orbit.target).addScaledVector(direction, distance);
      camera.updateProjectionMatrix();
      orbit.update();
    };
    function resize() {
      const width = Math.max(1, surface ? viewport.clientWidth : innerWidth);
      const height = Math.max(1, surface ? viewport.clientHeight : innerHeight);
      renderer.setSize(width, height);
      camera.aspect = width / height;
      fit();
    }
    model.update?.(0, values);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    teardown.push(() => observer.disconnect());
    if (!surface) document.querySelector('details')!.hidden = !Object.keys(schema).length;
    const fields = surface?.fields ?? document.querySelector<HTMLElement>('#fields')!;
    teardown.push(() => fields.replaceChildren());
    parameterForm(fields, schema, values, key => {
      model.update?.(0, values);
      surface?.onChange?.(key);
      if (key === 'length') fit();
    });
    const reset = surface?.reset ?? document.querySelector('button')!;
    reset.onclick = fit;
    teardown.push(() => { reset.onclick = null; });
    let last = performance.now();
    await renderer.setAnimationLoop(() => {
      const now = performance.now();
      model.update?.(Math.min((now - last) / 1000, 0.08), values);
      last = now;
      renderer.render(scene, camera);
      viewport.dataset.ready = 'true';
    });
    teardown.push(() => renderer.setAnimationLoop(null));
    return { fit, dispose: () => {
      if (!teardown.length) return;
      dispose();
      model.dispose?.();
    } };
  } catch (error) {
    dispose();
    throw error;
  }
}
