import {
  AdditiveBlending, BoxGeometry, BufferAttribute, Color, CylinderGeometry, DoubleSide, Group, Mesh,
  MeshBasicNodeMaterial, MeshStandardNodeMaterial, PlaneGeometry, PointLight,
} from 'three/webgpu';
import { abs, color, float, mx_noise_float, positionLocal, sin, smoothstep, uniform, uv, vec3 } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Fittings, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposeTree, updateState, visualModel, type MaterialSet } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition } from './definition.ts';

export { definition };

// Floor at y=0. The front of a sofa faces local +Z.
function outdoorSofa(materials: MaterialSet, w: number, d: number, tint: Color) {
  const parts = new Fittings();
  function box(min: Vec3, max: Vec3) {
    const g = new BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    parts.add(materials.teak, g);
  }
  function cushion(min: Vec3, max: Vec3, radius: number, tilt = 0) {
    const g = new RoundedBoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2], 3, radius);
    g.rotateX(tilt);
    g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tint.toArray(colors, 3 * i);
    g.setAttribute('color', new BufferAttribute(colors, 3));
    parts.add(materials.fabric, g);
  }
  const hw = w / 2;
  const hd = d / 2;
  // Teak frame: rails, legs and slatted arms.
  box([-hw, 0.08, -hd], [hw, 0.2, hd]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box([sx * hw - (sx > 0 ? 0.07 : 0), 0, sz * hd - (sz > 0 ? 0.07 : 0)], [sx * hw + (sx < 0 ? 0.07 : 0), 0.08, sz * hd + (sz < 0 ? 0.07 : 0)]);
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -hw : hw - 0.1;
    for (let k = 0; k < 4; k++) box([x0, 0.2 + k * 0.1, -hd], [x0 + 0.1, 0.26 + k * 0.1, hd]);
  }
  box([-hw, 0.2, -hd], [hw, 0.62, -hd + 0.06]);
  const n = Math.max(2, Math.round((w - 0.2) / 0.85));
  const cw = (w - 0.2) / n;
  for (let i = 0; i < n; i++) {
    const x0 = -hw + 0.1 + i * cw;
    cushion([x0 + 0.01, 0.2, -hd + 0.06], [x0 + cw - 0.01, 0.38, hd - 0.02], 0.05);
    cushion([x0 + 0.02, 0.36, -hd + 0.06], [x0 + cw - 0.02, 0.76, -hd + 0.24], 0.07, -0.15);
  }
  return parts.build('sofa');
}

function fireState() {
  return { ...createState(), power: uniform(1) };
}
type FireState = ReturnType<typeof fireState>;

function emberMaterial(U: FireState) {
  const m = new MeshStandardNodeMaterial({ color: 0x1a1512, roughness: 0.9 });
  const n = mx_noise_float(vec3(positionLocal.x.mul(9), positionLocal.z.mul(9), U.time.mul(0.6))).mul(0.5).add(0.5);
  m.emissiveNode = color(0xff5a14).mul(smoothstep(0.45, 0.9, n)).mul(3).mul(U.power);
  return m;
}

/** Flames: crossed quads with a scrolling noise mask, additive. */
function flames(U: FireState) {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending });
  m.fog = false;
  const q = uv();
  const rise = q.y;
  const n = mx_noise_float(vec3(q.x.mul(4), q.y.mul(3).sub(U.time.mul(2.2)), U.time.mul(0.4))).mul(0.5).add(0.5);
  const sway = sin(U.time.mul(3).add(q.y.mul(4))).mul(0.06).mul(rise);
  const body = smoothstep(0.5, 0.05, abs(q.x.sub(0.5).add(sway)).mul(float(1.6).add(rise.mul(1.8))));
  const shape = body.mul(smoothstep(1, 0.25, rise)).mul(smoothstep(0.0, 0.08, rise));
  const intensity = shape.mul(n.mul(1.4)).mul(smoothstep(0.15, 0.6, shape.add(n.mul(0.3))));
  m.colorNode = color(0xff8a2a).mul(intensity.mul(2.4)).add(color(0xffd27a).mul(intensity.mul(intensity).mul(2)));
  m.opacityNode = intensity.mul(U.power);
  const group = new Group();
  for (let k = 0; k < 3; k++) {
    const g = new PlaneGeometry(0.75, 0.75);
    g.translate(0, 0.375, 0);
    const mesh = new Mesh(g, m);
    mesh.rotation.y = (k / 3) * Math.PI;
    mesh.renderOrder = 20;
    group.add(mesh);
  }
  return group;
}

function firepit(materials: MaterialSet, state: FireState, radius: number, height: number, housing: boolean) {
  const group = new Group();
  group.name = housing ? 'firepit' : 'fire';
  if (housing) {
    const body = new Mesh(new CylinderGeometry(radius, radius - 0.04, height - 0.06, 40), materials.stone);
    body.position.y = (height - 0.06) / 2;
    const rim = new Mesh(new CylinderGeometry(radius, radius, 0.06, 40), materials.mullion);
    rim.position.y = height - 0.03;
    body.castShadow = body.receiveShadow = rim.castShadow = rim.receiveShadow = true;
    group.add(body, rim);
  }
  const embers = new Mesh(new CylinderGeometry(radius - 0.14, radius - 0.14, 0.064, 32), emberMaterial(state));
  embers.name = 'embers';
  embers.position.y = height - 0.028;
  const fire = flames(state);
  fire.name = 'flames';
  fire.position.y = height - 0.02;
  fire.scale.setScalar((radius - 0.14) / 0.51);
  const light = new PointLight(0xff8a3c, 0, 9, 2);
  light.position.set(0, height + 0.5, 0);
  group.add(embers, fire, light);
  return { group, light };
}

export function createFurniture(def: Definition, options: Values) {
  const structural = ['width', 'depth', 'upholstery', 'diameter', 'height'];
  return visualModel(def, options, structural, values => {
    const state = fireState();
    const group = new Group();
    const materials = createMaterials(state);
    if (def.id === 'sofa' || def.id === 'furniture') {
      const w = Number(values.width), d = Number(values.depth);
      const tint = new Color(String(values.upholstery));
      const main = outdoorSofa(materials, w, d, tint);
      group.add(main);
      if (def.id === 'furniture') {
        const sideWidth = Math.max(1.2, w - 0.4);
        const distance = Math.max(w / 2 + d / 2 + 0.1, Number(values.diameter) / 2 + d / 2 + 1.15);
        main.position.z = distance;
        main.rotation.y = Math.PI;
        for (const side of [-1, 1]) {
          const seat = outdoorSofa(materials, sideWidth, d, tint);
          seat.position.x = side * distance;
          seat.rotation.y = -side * Math.PI / 2;
          group.add(seat);
        }
      }
    }
    let light: PointLight | undefined;
    if (def.id !== 'sofa') {
      const housing = def.id !== 'fire';
      const pit = firepit(materials, state, Number(values.diameter) / 2, housing ? Number(values.height) : 0.06, housing);
      light = pit.light;
      group.add(pit.group);
    }
    return {
      group,
      update(dt: number, v: Values) {
        updateState(state, dt, v);
        if (!light) return;
        const time = state.time.value;
        const flicker = 0.75 + 0.25 * Math.sin(time * 13.7) * Math.sin(time * 7.3 + 1) + 0.1 * Math.sin(time * 31);
        state.power.value = Number(v.intensity);
        light.intensity = (2 + 18 * state.nightLights.value) * flicker * state.power.value;
      },
      dispose: () => disposeTree(group),
    };
  });
}

export function createModel(options: Values = {}) {
  return createFurniture(definition, options);
}
