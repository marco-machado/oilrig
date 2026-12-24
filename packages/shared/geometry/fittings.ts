import {
  BufferGeometry, CatmullRomCurve3, CylinderGeometry, Float32BufferAttribute, Group,
  InstancedMesh, type Material, Matrix4, Mesh, Quaternion, TubeGeometry, Vector3,
} from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
export type Vec3 = readonly [number, number, number];

const tmpQ = new Quaternion();
const tmpM = new Matrix4();
const UP = new Vector3(0, 1, 0);

/**
 * Merges geometries whether or not they are indexed (rounded boxes and extrusions are not). It
 * consumes them: the merged one is all that is left to dispose.
 */
export function mergeAll(geometries: readonly BufferGeometry[]): BufferGeometry {
  const mixed = geometries.some((g) => !g.index) && geometries.some((g) => !!g.index);
  const parts = mixed ? geometries.map((g) => (g.index ? g.toNonIndexed() : g)) : geometries;
  const merged = mergeGeometries([...parts], false);
  for (const g of new Set([...geometries, ...parts])) g.dispose();
  if (!merged) throw new Error('Geometries with different attributes cannot be merged');
  return merged;
}

/** A tube from a to b whose radius goes from ra to rb. */
export function taperedTube(a: Vec3, b: Vec3, ra: number, rb: number, segments = 14) {
  const va = new Vector3(...a);
  const vb = new Vector3(...b);
  const dir = vb.clone().sub(va);
  const len = dir.length();
  const g = new CylinderGeometry(rb, ra, len, segments, 1, false);
  tmpQ.setFromUnitVectors(UP, dir.normalize());
  tmpM.compose(va.add(vb).multiplyScalar(0.5), tmpQ, new Vector3(1, 1, 1));
  g.applyMatrix4(tmpM);
  return g;
}

/** A straight capped cylinder between two points. */
export function tubeGeometry(a: Vec3, b: Vec3, radius: number, segments = radius >= 1 ? 48 : radius >= 0.3 ? 28 : radius >= 0.1 ? 14 : 8) {
  return taperedTube(a, b, radius, radius, segments);
}

export type Surface = (u: number, v: number) => Vector3;

/** An indexed, UV-mapped sheet. Its front follows the v × u winding. */
export function surface(cols: number, rows: number, at: Surface) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const v = j / rows;
      const p = at(u, v);
      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i;
        const b = a + cols + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

export function piping(at: (t: number) => Vector3, segments: number, radius: number, closed = false) {
  const count = closed ? segments : segments + 1;
  const points = Array.from({ length: count }, (_, i) => at(i / segments));
  return new TubeGeometry(new CatmullRomCurve3(points, closed, 'centripetal'), segments, radius, radius < 0.001 ? 3 : radius < 0.003 ? 5 : 8, closed);
}

/** Takes geometry for a finish. The giver keeps the finish and gives the geometry away. */
export interface Parts {
  add(material: Material, ...geometries: BufferGeometry[]): void;
}

function bin(bins: Map<Material, BufferGeometry[]>, material: Material, geometries: readonly BufferGeometry[]) {
  if (!geometries.length) return;
  const parts = bins.get(material);
  if (parts) parts.push(...geometries);
  else bins.set(material, [...geometries]);
}

/**
 * Collects fixed geometry and draws it as one mesh per finish. A host can pass one to several
 * builders, so that a finish they share is drawn once. Whoever builds the group owns its
 * geometry (`disposeGeometry`). The finishes stay with whoever made them.
 *
 * A finish with `userData.castShadow` set to false casts no shadow.
 */
export class Fittings implements Parts {
  private readonly shaded = new Map<Material, BufferGeometry[]>();
  private readonly unshaded = new Map<Material, BufferGeometry[]>();
  /** For surfaces that neither cast nor receive shadows. */
  readonly shadowless: Parts = { add: (material, ...geometries) => bin(this.unshaded, material, geometries) };

  add(material: Material, ...geometries: BufferGeometry[]) {
    bin(this.shaded, material, geometries);
  }

  /** For a piece drawn around its own origin, which stands at `place`. */
  at(place: Matrix4): Parts {
    return { add: (material, ...geometries) => this.add(material, ...geometries.map((g) => g.applyMatrix4(place))) };
  }

  /** Merges what was collected and empties the collector. `placements` draws a copy at each. */
  build(name: string, placements?: ReadonlyArray<Matrix4>) {
    const group = new Group();
    group.name = name;
    for (const bins of [this.shaded, this.unshaded]) {
      for (const [material, parts] of bins) {
        const geometry = mergeAll(parts);
        let mesh: Mesh;
        if (placements) {
          const copies = new InstancedMesh(geometry, material, placements.length);
          placements.forEach((matrix, index) => copies.setMatrixAt(index, matrix));
          copies.instanceMatrix.needsUpdate = true;
          mesh = copies;
        } else {
          mesh = new Mesh(geometry, material);
        }
        mesh.name = material.name;
        mesh.receiveShadow = bins === this.shaded;
        mesh.castShadow = mesh.receiveShadow && material.userData.castShadow !== false;
        group.add(mesh);
      }
      bins.clear();
    }
    return group;
  }
}
