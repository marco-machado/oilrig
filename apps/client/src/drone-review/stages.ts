import {
  CircleGeometry, Color, DirectionalLight, Fog, HemisphereLight, Mesh, MeshStandardNodeMaterial,
  PMREMGenerator, Scene, Vector3, type WebGPURenderer,
} from 'three/webgpu';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { celestialAt, DIMS, getLayout, weatherOf } from '@oilrig/shared';
import { Atmosphere } from '../env/atmosphere.ts';
import { Ocean } from '../env/ocean/ocean.ts';
import { U } from '../state.ts';
import { createMaterials } from '../world/materials/index.ts';
import { buildProps } from '../world/props.ts';
import { buildStructure } from '../world/structure.ts';

export interface ReviewStage {
  scene: Scene;
  update(dt: number, time: number, eye: Vector3, refreshShadows: boolean): void;
}

export function helipadStage(renderer: WebGPURenderer): ReviewStage {
  const scene = new Scene();
  const layout = getLayout();
  const elements = new Set(['helideck', 'helideck-beam', 'helideck-strut', 'safety-net', 'net-rail', 'net-frame']);
  const pad = { ...layout, elements: layout.elements.filter(e => elements.has(e.kind)), props: layout.props.filter(p => p.kind === 'helipadLight') };
  const materials = createMaterials();
  scene.add(buildStructure(pad, materials), buildProps(pad, materials, 0).group);
  const compact = matchMedia('(max-width: 770px)').matches;
  const atmosphere = new Atmosphere(renderer, scene, { shadowMapSize: compact ? 1024 : 2048, shadowDistance: compact ? 65 : 44 });
  atmosphere.sun.shadow.radius = 2.5;
  const sea = new Ocean(renderer, { N: 128, rings: compact ? 162 : 200, sectors: compact ? 128 : 176 });
  scene.add(sea.mesh);
  const sky = celestialAt(Date.UTC(2026, 11, 21, 11, 15));
  const weather = { ...weatherOf('fair', 114), cloudCover: 0.58, windSpeed: 4.1 };
  // Broad deck bounce warms the shadow side of the pearl and neutralises blue skylight in the footwell.
  scene.add(new HemisphereLight(0xfff1df, 0xe8d2bd, 6.0));
  return {
    scene,
    update(dt, time, eye, refreshShadows) {
      atmosphere.sky.hiddenBelow.value = -2;
      atmosphere.update(dt, eye, sky, weather);
      sea.update(time + 40, dt, eye, weather.windSpeed, weather.windDirection);
      atmosphere.sky.hiddenBelow.value = sea.coversBelow(eye.y, weather.windSpeed);
      atmosphere.sun.intensity *= 0.55;
      atmosphere.sun.shadow.intensity = 0.86;
      atmosphere.sun.shadow.autoUpdate = false;
      atmosphere.sun.shadow.needsUpdate = refreshShadows;
      U.sunIntensity.value = atmosphere.sun.intensity;
      U.exposure.value *= 0.83;
    },
  };
}

export function studioStage(renderer: WebGPURenderer): ReviewStage {
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.035).texture;
  scene.environmentIntensity = 0.96;
  room.dispose();
  pmrem.dispose();
  scene.background = new Color(0xc7cdce);
  scene.fog = new Fog(0xc7cdce, 30, 100);
  const pad = new Vector3(...DIMS.DRONE.pad);
  const floor = new Mesh(new CircleGeometry(150, 120), new MeshStandardNodeMaterial({ color: 0xa7aaa6, roughness: 0.66 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(pad).y -= 0.012;
  floor.receiveShadow = true;
  scene.add(floor);
  const key = new DirectionalLight(0xffecd5, 2.8);
  key.position.copy(pad).add(new Vector3(-5, 8, -4));
  key.target.position.copy(pad);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.2, far: 28 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.008;
  key.shadow.bias = -0.00025;
  const rim = new DirectionalLight(0xc8e4ef, 1.0);
  rim.position.copy(pad).add(new Vector3(4, 4, 6));
  rim.target.position.copy(pad);
  scene.add(key, key.target, rim, rim.target);
  return {
    scene,
    update(_dt, _time, _eye, refreshShadows) {
      key.shadow.autoUpdate = false;
      key.shadow.needsUpdate = refreshShadows;
      U.wetness.value = 0;
      U.nightLights.value = 0;
      U.ambient.value.setScalar(1);
      U.exposure.value = 0.74;
    },
  };
}
