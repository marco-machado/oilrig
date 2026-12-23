import {
  BufferAttribute, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial,
  Quaternion, Vector3, type Material,
} from 'three/webgpu';
import { color, float, mix, positionLocal, sin, vec3 } from 'three/tsl';
import { Fittings, tubeGeometry } from '@oilrig/geometry';
import { createMaterials, createState, disposeTree, updateState, visualModel, type FinishState } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition, type Equipment } from './definition.ts';

export { definition };

function windsock(U: FinishState) {
  const group = new Group();
  const geo = new CylinderGeometry(0.32, 0.12, 1.8, 20, 12, true);
  geo.rotateZ(Math.PI / 2);
  geo.translate(0.9, 0, 0);
  const m = new MeshStandardNodeMaterial();
  m.side = DoubleSide;
  const x = positionLocal.x.div(1.8);
  const stripe = sin(x.mul(Math.PI * 5)).greaterThan(0);
  m.colorNode = mix(color(0xf2f0ea), color(0xff5a14), stripe.select(float(1), float(0)));
  m.roughnessNode = float(0.8);
  const flutter = sin(U.time.mul(9).sub(x.mul(9))).mul(x).mul(0.05).mul(U.windSpeed.div(10).add(0.2));
  m.positionNode = positionLocal.add(vec3(0, flutter, flutter.mul(0.6)));
  const sock = new Mesh(geo, m);
  sock.castShadow = true;
  group.add(sock);
  const ring = new Mesh(new CylinderGeometry(0.34, 0.34, 0.05, 20, 1, true).rotateZ(Math.PI / 2), m);
  group.add(ring);
  group.name = 'sock';
  return group;
}

// The mounting edge is at y=0 and the feet hang below it.
function ladder(width: number, height: number, spacing: number, steel: Material) {
  const parts = new Fittings();
  const half = width / 2;
  for (const x of [-half, half]) parts.add(steel, tubeGeometry([x, 0, 0], [x, -height, 0], 0.025, 8));
  for (let i = 1; i * spacing < height; i++) {
    const y = -i * spacing;
    parts.add(steel, tubeGeometry([-half, y, 0], [half, y, 0], 0.016, 6));
  }
  return parts.build('boarding-ladder');
}

/** One rope, from a moving cleat to a bollard, both expressed in the same local frame. */
function mooringLine(material: Material) {
  const sections = 12;
  const cylinder = new CylinderGeometry(0.018, 0.018, 1, 6).translate(0, 0.5, 0);
  const colors = new Float32Array(cylinder.getAttribute('position').count * 3).fill(0.75);
  cylinder.setAttribute('color', new BufferAttribute(colors, 3));
  const mesh = new InstancedMesh(cylinder, material, sections);
  mesh.name = 'rope';
  mesh.castShadow = true;
  const up = new Vector3(0, 1, 0);
  const a = new Vector3(), b = new Vector3(), p = new Vector3(), q = new Vector3(), axis = new Vector3();
  const scale = new Vector3(1, 1, 1);
  const rotation = new Quaternion();
  const matrix = new Matrix4();
  function position(v: Values) {
    a.set(Number(v.startX), Number(v.startY), Number(v.startZ));
    b.set(Number(v.endX), Number(v.endY), Number(v.endZ));
    const sag = a.distanceTo(b) * Number(v.sag);
    p.copy(a);
    mesh.count = 0;
    for (let i = 1; i <= sections; i++) {
      const t = i / sections;
      q.lerpVectors(a, b, t);
      q.y -= sag * 4 * t * (1 - t);
      axis.subVectors(q, p);
      scale.y = axis.length();
      if (scale.y > 1e-6) {
        rotation.setFromUnitVectors(up, axis.normalize());
        mesh.setMatrixAt(mesh.count++, matrix.compose(p, rotation, scale));
      }
      p.copy(q);
    }
    mesh.instanceMatrix.needsUpdate = true;
    // Bounds depend on both endpoints and must follow them as the vessel moves.
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }
  return { mesh, position };
}

export function createEquipment(def: Definition, options: Values) {
  const structural = ['kind', 'width', 'height', 'spacing', 'mastHeight', 'radius', 'length'];
  return visualModel(def, options, structural, values => {
    const kind = (def.id === 'deck-equipment' ? values.kind : def.id) as Equipment;
    const group = new Group();
    group.name = kind;
    const state = createState();
    const materials = createMaterials(state, kind === 'boarding-ladder' ? 3 : 20);
    let animate: ((v: Values) => void) | undefined;
    switch (kind) {
      case 'windsock': {
        const h = Number(values.mastHeight);
        const mast = new Mesh(tubeGeometry([0, 0, 0], [0, h, 0], 0.06), materials.steelGrey);
        mast.receiveShadow = mast.castShadow = true;
        const sock = windsock(state);
        sock.position.y = h - 0.1;
        group.add(mast, sock);
        animate = () => {
          const wind = state.windDir.value;
          const droop = (1 - Math.min(1, state.windSpeed.value / 14)) * 1.25;
          sock.rotation.set(0, Math.atan2(-wind.y, wind.x), -droop, 'YXZ');
        };
        break;
      }
      case 'boarding-ladder':
        group.add(ladder(Number(values.width), Number(values.height), Math.max(0.15, Number(values.spacing)), materials.steelGrey));
        break;
      case 'dock-fender': {
        const half = Number(values.length) / 2;
        const fender = new Mesh(tubeGeometry([0, -half, 0], [0, half, 0], Number(values.radius), 16), materials.rubber);
        fender.receiveShadow = fender.castShadow = true;
        group.add(fender);
        break;
      }
      case 'mooring-line': {
        const rope = mooringLine(materials.fabric);
        group.add(rope.mesh);
        animate = rope.position;
        break;
      }
    }
    return {
      group,
      update(dt: number, v: Values) {
        updateState(state, dt, v);
        animate?.(v);
      },
      dispose: () => disposeTree(group),
    };
  });
}

export function createModel(options: Values = {}) {
  return createEquipment(definition, options);
}
