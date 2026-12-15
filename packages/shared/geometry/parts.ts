import {
  CatmullRomCurve3, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry,
  TorusGeometry, TubeGeometry, Vector3, type BufferGeometry, type Material,
} from 'three/webgpu';

export type Point = [number, number, number];
export const finish = (color: number, metalness = 0.28, roughness = 0.32) =>
  new MeshStandardMaterial({ color, metalness, roughness });
export const lamp = (color: number) =>
  new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.2 });

export function parts(group: Group) {
  const sphere = new SphereGeometry(1, 40, 24);
  function add(geometry: BufferGeometry, material: Material, p: Point) {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...p);
    group.add(mesh);
    return mesh;
  }
  function oval(m: Material, p: Point, x: number, y = x, z = x) {
    const mesh = add(sphere, m, p);
    mesh.scale.set(x, y, z);
    return mesh;
  }
  function shaft(m: Material, a: Point, b: Point, r: number, end = r) {
    const axis = new Vector3(...b).sub(new Vector3(...a));
    const mesh = add(new CylinderGeometry(end, r, axis.length(), 32), m, a);
    mesh.position.addScaledVector(axis, 0.5);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
    return mesh;
  }
  function hoop(m: Material, p: Point, radius: number, wire: number) {
    return add(new TorusGeometry(radius, wire, 12, 64), m, p);
  }
  function tube(m: Material, points: Point[], r: number) {
    const path = new CatmullRomCurve3(points.map(p => new Vector3(...p)));
    return add(new TubeGeometry(path, 48, r, 12), m, [0, 0, 0]);
  }
  return { add, oval, shaft, hoop, tube };
}

// Reparent fittings drawn in model coordinates while preserving their rest positions.
export function pivot(parent: Group, at: Point, build: () => void) {
  const first = parent.children.length;
  build();
  const children = parent.children.slice(first);
  const joint = new Group();
  joint.position.set(...at);
  parent.add(joint);
  for (const child of children) joint.attach(child);
  return joint;
}
