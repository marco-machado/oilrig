import {
  CircleGeometry, Color, DirectionalLight, Fog, Mesh, MeshStandardNodeMaterial,
  PMREMGenerator, Scene, type WebGPURenderer,
} from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function studioStage(renderer: WebGPURenderer) {
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.035);
  scene.environment = environment.texture;
  room.dispose();
  pmrem.dispose();
  const backdrop = new Color(0xc7cdce);
  const fog = new Fog(0xc7cdce, 30, 100);
  scene.background = backdrop;
  scene.fog = fog;
  const floor = new Mesh(new CircleGeometry(150, 120), new MeshStandardNodeMaterial({ color: 0xa7aaa6, roughness: 0.66 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.012;
  floor.receiveShadow = true;
  scene.add(floor);
  const key = new DirectionalLight(0xffecd5, 2.8);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.00025;
  const rim = new DirectionalLight(0xc8e4ef, 1.0);
  rim.position.set(4, 4, 6);
  scene.add(key, key.target, rim, rim.target);
  /** Sized for an aircraft at 1. The light moves back with its shadow frustum and keeps its direction. */
  function fit(scale: number) {
    fog.near = 30 * scale;
    fog.far = 100 * scale;
    floor.scale.setScalar(scale);
    key.position.set(-5, 8, -4).multiplyScalar(scale);
    const reach = 9 * scale;
    Object.assign(key.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.2 * scale, far: 28 * scale });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = 0.008 * scale;
  }
  fit(1);
  return {
    scene,
    fit,
    update(refreshShadows: boolean, night: boolean, bright = 0xa7aaa6) {
      backdrop.set(night ? 0x0b1421 : 0xc7cdce);
      fog.color.copy(backdrop);
      scene.environmentIntensity = night ? 0.21 : 0.96;
      floor.material.color.set(night ? 0x455365 : bright);
      floor.material.roughness = night ? 0.42 : 0.66;
      key.color.set(night ? 0xaccbff : 0xffecd5);
      key.intensity = night ? 0.68 : 2.8;
      rim.intensity = night ? 1.65 : 1;
      key.shadow.autoUpdate = false;
      key.shadow.needsUpdate = refreshShadows;
    },
    dispose() {
      environment.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      key.dispose();
      rim.dispose();
      scene.clear();
    },
  };
}
