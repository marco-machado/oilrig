import { BoxGeometry, CircleGeometry, Group, Mesh, MeshStandardNodeMaterial, PointLight, SphereGeometry, Vector3 } from 'three/webgpu';
import { tubeGeometry } from '@oilrig/geometry';
import { createMaterials, createState, disposeTree, updateState, visualModel } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition, type Fixture } from './definition.ts';

export { definition };

const lamps = {
  'bollard-lamp':      { color: 0xffcf96, intensity: 5, distance: 5, y: 0.75 },
  'helipad-edge-light': { color: 0x30ff60, intensity: 6, distance: 8, y: 0.3 },
  floodlight:          { color: 0xfff8ee, intensity: 60, distance: 26, y: 0.6 },
  downlight:           { color: 0xffd2a0, intensity: 14, distance: 7.5, y: 0 },
  'bulkhead-lamp':     { color: 0xffedd0, intensity: 14, distance: 10, y: 0 },
  'obstruction-light': { color: 0xff2010, intensity: 4, distance: 6, y: 0 },
};

export function createFixture(def: Definition, options: Values) {
  return visualModel(def, options, ['fixture'], values => {
    const kind = (def.id === 'lighting' ? values.fixture : def.id) as Fixture;
    const state = createState();
    const materials = createMaterials(state);
    const group = new Group();
    group.name = kind;
    const { color, intensity, distance, y } = lamps[kind];
    const light = new PointLight(color, 0, distance, 2);
    light.position.y = y;
    group.add(light);
    const green = kind === 'helipad-edge-light';
    const red = kind === 'obstruction-light';
    const bulb = new MeshStandardNodeMaterial({
      color: green || red ? 0x111111 : 0x2a2a2a,
      roughness: green || red ? 0.4 : 0.5, metalness: green || red ? 0 : 0.3,
      emissive: green ? 0x2bff5c : red ? 0xff2a14 : 0xffd7a3,
    });
    const pole = (bottom: number, top: number, radius: number) =>
      tubeGeometry([0, bottom, 0], [0, top, 0], radius, 12);
    let head: Mesh | undefined;
    switch (kind) {
      case 'bollard-lamp':
        group.add(new Mesh(pole(0, 0.7, 0.07), materials.mullion),
          new Mesh(pole(0.62, 0.72, 0.075), bulb), new Mesh(pole(0.72, 0.76, 0.09), materials.mullion));
        break;
      case 'helipad-edge-light':
        group.add(new Mesh(new SphereGeometry(0.08, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), bulb));
        break;
      case 'floodlight':
        head = new Mesh(new BoxGeometry(0.34, 0.26, 0.14), bulb);
        head.position.y = 0.65;
        group.add(new Mesh(pole(0, 0.55, 0.04), materials.steelGray), head);
        light.userData.aim = new Vector3();
        light.userData.cone = 0.62;
        break;
      case 'downlight':
        group.add(new Mesh(new CircleGeometry(0.09, 16).rotateX(Math.PI / 2).translate(0, -0.001, 0), bulb));
        light.userData.aim = new Vector3(0, -1, 0);
        light.userData.cone = 0.62;
        break;
      case 'bulkhead-lamp':
        group.add(new Mesh(new BoxGeometry(0.28, 0.1, 0.16), bulb));
        light.userData.aim = new Vector3(0, -1, 0);
        light.userData.cone = 0.05;
        break;
      case 'obstruction-light':
        group.add(new Mesh(new SphereGeometry(0.12, 12, 8), bulb));
        break;
    }
    for (const child of group.children) {
      if (child instanceof Mesh) child.castShadow = child.receiveShadow = true;
    }
    return {
      group,
      update(dt: number, v: Values) {
        updateState(state, dt, v);
        const night = state.nightLights.value;
        let factor = green ? 0.15 + 0.85 * night : night;
        if (red) {
          const hz = Number(v.blinkRate);
          const on = hz === 0 || Math.sin(state.time.value * 2 * Math.PI * hz) > 0.2;
          factor = (0.25 + 0.75 * night) * (on ? 1 : 0.05);
        }
        // Clustered lighting reads a world-space beam even when the host rotates the fixture.
        if (head) {
          head.rotation.set(Number(v.depression) * Math.PI / 180, Number(v.heading) * Math.PI / 180, 0, 'YXZ');
          head.getWorldDirection(light.userData.aim);
        } else if (light.userData.aim) {
          group.updateWorldMatrix(true, false);
          light.userData.aim.set(0, -1, 0).transformDirection(group.matrixWorld);
        }
        factor *= Number(v.brightness);
        bulb.emissiveIntensity = (green ? 14 : red ? 30 : 18) * factor;
        light.intensity = v.spill ? intensity * factor : 0;
      },
      dispose: () => disposeTree(group),
    };
  });
}

export function createModel(options: Values = {}) {
  return createFixture(definition, options);
}
