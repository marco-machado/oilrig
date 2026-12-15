import {
  BufferGeometry, CanvasTexture, DataTexture, Group, InstancedBufferAttribute, InstancedMesh,
  Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, MeshStandardNodeMaterial, Object3D,
  Texture, Vector3,
} from 'three/webgpu';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// GLTFExporter flips the normal map's green channel using drawImage. The OR-04
// upholstery is generated as raw RGBA bytes, which need a canvas for that step.
function normalMap(map: Texture | null, owned: Set<Texture>) {
  if (!(map instanceof DataTexture)) return map;
  const { width, height, data } = map.image;
  if (!data) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const normal = new CanvasTexture(canvas);
  owned.add(normal);
  normal.flipY = map.flipY;
  normal.wrapS = map.wrapS;
  normal.wrapT = map.wrapT;
  normal.repeat.copy(map.repeat);
  return normal;
}

// Preserve the standard finish and freeze any canvas-driven instrument at export time.
function finish(source: MeshStandardMaterial | MeshStandardNodeMaterial | MeshBasicMaterial, owned: Set<Texture>) {
  const common = {
    name: source.name, color: source.color, map: source.map, vertexColors: source.vertexColors,
    transparent: source.transparent, opacity: source.opacity, alphaTest: source.alphaTest, side: source.side,
  };
  if (!('metalness' in source)) {
    if (source.transparent && 'opacityNode' in source && source.opacityNode) {
      common.opacity = source.name === 'Light diffusion' ? 0.05 : 0.25;
      common.color = source.color.clone().set(0x19242d);
    }
    return new MeshBasicMaterial(common);
  }
  const result = new MeshStandardMaterial({
    ...common, metalness: source.metalness, roughness: source.roughness,
    normalMap: normalMap(source.normalMap, owned), normalScale: source.normalScale,
    emissive: source.emissive, emissiveIntensity: source.emissive.getHex() ? source.emissiveIntensity : 1, emissiveMap: source.emissiveMap,
    roughnessMap: source.roughnessMap, metalnessMap: source.metalnessMap,
  });
  if (source.name === 'Panoramic laminated glass') {
    result.color.set(0x112c3f);
    result.opacity = 0.25;
  }
  if (source instanceof MeshStandardNodeMaterial) {
    source.emissiveNode?.traverse(node => {
      if (!('value' in node) || !(node.value instanceof CanvasTexture)) return;
      const image = node.value.image as HTMLCanvasElement;
      const copy = image.cloneNode(false) as HTMLCanvasElement;
      copy.getContext('2d')!.drawImage(image, 0, 0);
      result.emissive.set(0xffffff);
      result.emissiveMap = new CanvasTexture(copy);
      owned.add(result.emissiveMap);
      result.emissiveMap.colorSpace = node.value.colorSpace;
    });
  }
  return result;
}

function copyGeometry(node: Mesh) {
  const geometry = new BufferGeometry().copy(node.geometry);
  for (const name of Object.keys(geometry.attributes)) {
    if (!['position', 'normal', 'uv', 'uv1', 'tangent', 'color'].includes(name)) geometry.deleteAttribute(name);
  }
  const { normal, uv } = geometry.attributes;
  if (!normal) return geometry;
  geometry.normalizeNormals();
  if (!geometry.index || !uv || geometry.hasAttribute('tangent') ||
      ![node.material].flat().some(material => 'normalMap' in material && material.normalMap)) return geometry;

  // At a collapsed UV seam (e.g. the centre of the carpet) the generated normal
  // or tangent can be zero. glTF requires a unit vector for both.
  const n = new Vector3(), t = new Vector3();
  for (let i = 0; i < normal.count; i++) {
    if (!n.fromBufferAttribute(normal, i).lengthSq()) normal.setXYZ(i, 0, 1, 0);
  }
  geometry.computeTangents();
  const tangent = geometry.attributes.tangent;
  for (let i = 0; i < tangent.count; i++) {
    if (t.fromBufferAttribute(tangent, i).lengthSq() > 0) continue;
    n.fromBufferAttribute(normal, i);
    if (Math.abs(n.y) < 0.9) t.set(n.z, 0, -n.x);
    else t.set(0, -n.z, n.y);
    t.normalize();
    tangent.setXYZW(i, t.x, t.y, t.z, 1);
  }
  return geometry;
}

/** Copy a single instant before asynchronous encoding. Omit stage transforms, lights and live userData. */
export function snapshot(root: Object3D, owned = new Set<Texture>()) {
  const materials = new Map<Material, Material>();
  const geometries = new Map<BufferGeometry, BufferGeometry>();
  function material(source: MeshStandardMaterial) {
    if (!materials.has(source)) materials.set(source, finish(source, owned));
    return materials.get(source)!;
  }
  function copy(node: Object3D) {
    let dest: Object3D = new Group();
    if (node instanceof Mesh) {
      let geometry = geometries.get(node.geometry);
      if (!geometry) {
        geometry = copyGeometry(node);
        geometries.set(node.geometry, geometry);
      }
      const mat = Array.isArray(node.material) ? node.material.map(material) : material(node.material);
      if (node instanceof InstancedMesh) {
        const mesh = new InstancedMesh(geometry, mat, node.count);
        mesh.instanceMatrix.copy(node.instanceMatrix);
        if (node.instanceColor) mesh.instanceColor = new InstancedBufferAttribute(node.instanceColor.array.slice(), 3);
        dest = mesh;
      } else dest = new Mesh(geometry, mat);
    }
    dest.name = node.name;
    if (node !== root) {
      dest.position.copy(node.position);
      dest.quaternion.copy(node.quaternion);
      dest.scale.copy(node.scale);
    }
    for (const child of node.children) {
      if (!child.visible || child.userData.modelKitHelper) continue;
      const part = copy(child);
      if (part instanceof Mesh || part.children.length) dest.add(part);
    }
    return dest;
  }
  return copy(root);
}

export async function encodeGLB(group: Object3D) {
  const owned = new Set<Texture>();
  const copy = snapshot(group, owned);
  try {
    const result = await new GLTFExporter().parseAsync(copy, { binary: true });
    if (!(result instanceof ArrayBuffer)) throw new Error('Unable to encode this model as GLB.');
    return result;
  } finally {
    // Most texture maps still belong to the live model.
    const resources = new Set<Material | BufferGeometry | Texture>(owned);
    copy.traverse(node => {
      if (!(node instanceof Mesh)) return;
      if (node instanceof InstancedMesh) node.dispose();
      resources.add(node.geometry);
      for (const material of [node.material].flat()) resources.add(material);
    });
    for (const resource of resources) resource.dispose();
  }
}
