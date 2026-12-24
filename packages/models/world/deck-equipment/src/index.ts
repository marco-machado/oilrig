import {
  BufferAttribute, type BufferGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshStandardNodeMaterial,
  Quaternion, Vector3, type Material,
} from 'three/webgpu';
import { color, float, mix, positionLocal, sin, vec3 } from 'three/tsl';
import { Fittings, tubeGeometry, type Vec3 } from '@oilrig/geometry';
import { createMaterials, createState, disposal, disposeTree, updateState, visualModel, type FinishState } from '@oilrig/geometry/finishes';
import type { Definition, Values } from '@oilrig/model-api';
import { definition, type Equipment } from './definition.ts';

export { definition };

export type Wind = Pick<FinishState, 'time' | 'windDir' | 'windSpeed'>;

/** The sock flies from its group's origin. `update` turns it downwind and lifts it as the wind strengthens. */
function windsock(U: Wind) {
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
  function update() {
    const wind = U.windDir.value;
    const droop = (1 - Math.min(1, U.windSpeed.value / 14)) * 1.25;
    group.rotation.set(0, Math.atan2(-wind.y, wind.x), -droop, 'YXZ');
  }
  return { group, update, material: m };
}

/** `at` is the middle of the mounting edge. The feet hang below it. */
function ladder([x, y, z]: Vec3, width: number, height: number, spacing = 0.3) {
  const half = width / 2;
  const parts = [-half, half].map(side => tubeGeometry([x + side, y, z], [x + side, y - height, z], 0.025, 8));
  for (let i = 1; i * spacing < height; i++) {
    parts.push(tubeGeometry([x - half, y - i * spacing, z], [x + half, y - i * spacing, z], 0.016, 6));
  }
  return parts;
}

const mast = (base: Vec3, top: Vec3, radius = 0.06) => tubeGeometry(base, top, radius);

function fender([x, y, z]: Vec3, length = 1.8, radius = 0.26) {
  return tubeGeometry([x, y - length / 2, z], [x, y + length / 2, z], radius, 16);
}

const SECTIONS = 12;
/** How far a line hangs at its middle, for each meter between its ends. */
const SAG = 0.0375;
const UP = new Vector3(0, 1, 0);

/** `count` ropes in one draw. Their ends are in the mesh's own frame. `shade` tints an upholstery finish: 1 is white. */
export function createMooringLines(material: Material, count: number, shade = 0.75) {
  const cylinder = new CylinderGeometry(0.018, 0.018, 1, 6).translate(0, 0.5, 0);
  const colors = new Float32Array(cylinder.getAttribute('position').count * 3).fill(shade);
  cylinder.setAttribute('color', new BufferAttribute(colors, 3));
  const mesh = new InstancedMesh(cylinder, material, count * SECTIONS);
  mesh.name = 'rope';
  mesh.castShadow = true;
  const p = new Vector3(), q = new Vector3(), axis = new Vector3();
  const scale = new Vector3(1, 1, 1);
  const rotation = new Quaternion();
  const matrix = new Matrix4();
  /** Hangs one line from `a` to `b`, `sag` meters below the straight line at its middle. */
  function hang(line: number, a: Vector3, b: Vector3, sag = Math.max(0.05, a.distanceTo(b) * SAG)) {
    p.copy(a);
    for (let i = 1; i <= SECTIONS; i++) {
      const t = i / SECTIONS;
      q.lerpVectors(a, b, t);
      q.y -= sag * 4 * t * (1 - t);
      axis.subVectors(q, p);
      scale.y = axis.length();
      // Coincident ends leave no direction to point in, and nothing to draw.
      if (scale.y > 1e-6) rotation.setFromUnitVectors(UP, axis.divideScalar(scale.y));
      mesh.setMatrixAt(line * SECTIONS + i - 1, matrix.compose(p, rotation, scale));
      p.copy(q);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  return { mesh, hang };
}

export function createEquipment(def: Definition, options: Values) {
  const structural = ['kind', 'width', 'height', 'spacing', 'mastHeight', 'radius', 'length'];
  return visualModel(def, options, structural, values => {
    const kind = (def.id === 'deck-equipment' ? values.kind : def.id) as Equipment;
    const group = new Group();
    group.name = kind;
    const state = createState();
    const materials = createMaterials(state, { altitude: kind === 'boarding-ladder' ? 3 : 20 });
    let animate: ((v: Values) => void) | undefined;
    const add = (material: Material, ...geometries: BufferGeometry[]) => {
      const parts = new Fittings();
      parts.add(material, ...geometries);
      group.add(parts.build(kind));
    };
    switch (kind) {
      case 'windsock': {
        const h = Number(values.mastHeight);
        add(materials.steelGray, mast([0, 0, 0], [0, h, 0]));
        const sock = windsock(state);
        sock.group.position.y = h - 0.1;
        group.add(sock.group);
        animate = sock.update;
        break;
      }
      case 'boarding-ladder':
        add(materials.steelGray, ...ladder([0, 0, 0], Number(values.width), Number(values.height), Math.max(0.15, Number(values.spacing))));
        break;
      case 'dock-fender':
        add(materials.rubber, fender([0, 0, 0], Number(values.length), Number(values.radius)));
        break;
      case 'mooring-line': {
        const rope = createMooringLines(materials.fabric, 1);
        group.add(rope.mesh);
        const a = new Vector3(), b = new Vector3();
        animate = v => {
          a.set(Number(v.startX), Number(v.startY), Number(v.startZ));
          b.set(Number(v.endX), Number(v.endY), Number(v.endZ));
          rope.hang(0, a, b, a.distanceTo(b) * Number(v.sag));
          // Bounds depend on both endpoints and must follow them as the vessel moves.
          rope.mesh.computeBoundingBox();
          rope.mesh.computeBoundingSphere();
        };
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

/** What stands still. The socks move, so they are always in the group. */
type Fixed = 'masts' | 'ladders' | 'fenders';

export type DeckEquipmentInputs = {
  masts?: ReadonlyArray<{ base: Vec3; top: Vec3; radius: number }>;
  ladders?: ReadonlyArray<{ position: Vec3; width: number; height: number }>;
  fenders?: readonly Vec3[];
  finishes: { steelGray: Material; rubber: Material };
  /** The collector for each kind of part that stands still. Without it they are in `group`, one mesh per finish. */
  into?: (part: Fixed) => Fittings;
} & ({ windsocks?: undefined; wind?: undefined } | {
  /** Where each sock is tied to its mast. */
  windsocks: readonly Vec3[];
  wind: Wind;
});

/** A host's deck equipment, in its world's frame. */
export function createDeckEquipment({ masts = [], ladders = [], fenders = [], finishes, into, ...flying }: DeckEquipmentInputs) {
  const own = new Fittings();
  const parts = (part: Fixed) => into?.(part) ?? own;
  parts('masts').add(finishes.steelGray, ...masts.map(m => mast(m.base, m.top, m.radius)));
  parts('ladders').add(finishes.steelGray, ...ladders.flatMap(l => ladder(l.position, l.width, l.height)));
  parts('fenders').add(finishes.rubber, ...fenders.map(at => fender(at)));
  const group = own.build('deck-equipment');
  const socks = flying.windsocks?.map(at => {
    const sock = windsock(flying.wind);
    sock.group.position.set(...at);
    group.add(sock.group);
    return sock;
  }) ?? [];
  const update = () => { for (const sock of socks) sock.update(); };
  update();
  return { group, update, dispose: disposal(group, socks.map(sock => sock.material)) };
}

export function createModel(options: Values = {}) {
  return createEquipment(definition, options);
}
