import {
  Box3, BufferGeometry, CanvasTexture, DataTexture, Group, InstancedBufferAttribute, InstancedMesh,
  Line, Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, MeshStandardNodeMaterial, Object3D, Points,
  Skeleton, SkinnedMesh, Texture, Vector3,
} from 'three/webgpu';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { DIMS } from '@oilrig/shared';
import type { Entry } from './catalog.ts';
import { loadGLB } from './portable/glb.ts';
import type { Parameters } from './parameters.ts';

// GLTFExporter flips the normal map's green channel using drawImage. The OR-04
// upholstery is generated as raw RGBA bytes, which need a canvas for that step.
function normalMap(map: Texture | null) {
  if (!(map instanceof DataTexture)) return map;
  const { width, height, data } = map.image;
  if (!data) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const normal = new CanvasTexture(canvas);
  normal.flipY = map.flipY;
  normal.wrapS = map.wrapS;
  normal.wrapT = map.wrapT;
  normal.repeat.copy(map.repeat);
  return normal;
}

// Preserve the standard finish and freeze any canvas-driven instrument at export time.
function finish(source: MeshStandardMaterial | MeshStandardNodeMaterial | MeshBasicMaterial) {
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
    normalMap: normalMap(source.normalMap), normalScale: source.normalScale,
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
export function snapshot(root: Object3D) {
  const materials = new Map<Material, Material>();
  const geometries = new Map<BufferGeometry, BufferGeometry>();
  function material(source: MeshStandardMaterial) {
    if (!materials.has(source)) materials.set(source, finish(source));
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
      if (!child.visible) continue;
      const part = copy(child);
      if (part instanceof Mesh || part.children.length) dest.add(part);
    }
    return dest;
  }
  return copy(root);
}

export async function encodeGLB(group: Object3D) {
  const result = await new GLTFExporter().parseAsync(snapshot(group), { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error('Unable to encode this model as GLB.');
  return result;
}

function release(root: Object3D) {
  root.removeFromParent();
  const resources = new Set<Material | BufferGeometry | Texture | Skeleton>();
  root.traverse(node => {
    if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
    resources.add(node.geometry);
    if (node instanceof InstancedMesh) node.dispose();
    if (node instanceof SkinnedMesh) resources.add(node.skeleton);
    for (const mat of [node.material].flat()) {
      resources.add(mat);
      for (const prop of Object.values(mat)) if (prop instanceof Texture) resources.add(prop);
    }
  });
  for (const resource of resources) {
    if (resource instanceof Texture && resource.image instanceof ImageBitmap) resource.image.close();
    resource.dispose();
  }
}

export async function importedEntry(file: File): Promise<Entry> {
  const bytes = await file.arrayBuffer();
  const asset = await loadGLB(bytes);
  const bounds = new Box3().setFromObject(asset.group);
  const size = bounds.getSize(new Vector3());
  const extent = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(extent) || extent <= 0) {
    release(asset.group);
    throw new Error('This GLB has no visible geometry.');
  }
  const parameters: Parameters = {};
  if (asset.animations.length) {
    parameters.playing = { type: 'toggle', label: 'Play animation', initial: !matchMedia('(prefers-reduced-motion: reduce)').matches };
    parameters.clip = { type: 'select', label: 'Animation', initial: '0', options: asset.animations.map((a, i) =>
      ({ value: String(i), label: a.name || 'Clip ' + (i + 1) })) };
    parameters.rate = { type: 'range', label: 'Speed', min: 0.1, max: 2, step: 0.1, initial: 1, unit: '×' };
  }
  const title = file.name.replace(/\.glb$/i, '') || 'Imported model';
  const pad = new Group();
  pad.position.set(...DIMS.DRONE.pad);
  const center = bounds.getCenter(new Vector3());
  const placement = new Group();
  placement.position.set(-center.x, -bounds.min.y, -center.z);
  placement.add(asset.group);
  pad.scale.setScalar(6 / extent);
  pad.add(placement);
  const target = pad.position.clone();
  target.y += size.y * pad.scale.y / 2;
  const directions: Record<string, Vector3> = {
    overview: new Vector3(1, 0.6, 1.5), front: new Vector3(0, 0, 1),
    profile: new Vector3(1, 0, 0), top: new Vector3(0, 1, 0.001),
  };
  return {
    id: 'imported', label: 'Local GLB', title, code: 'LOCAL · GLB', views: Object.keys(directions),
    create: () => ({
      group: pad, parameters, glb: bytes, dispose: () => release(pad),
      frame(view, camera) {
        camera.fov = 35;
        const distance = size.length() * pad.scale.y * 0.55 / Math.sin(Math.atan(Math.tan(35 * Math.PI / 360) * Math.min(1, camera.aspect)));
        camera.position.copy(target).addScaledVector(directions[view].clone().normalize(), distance);
        return target.clone();
      },
      update(dt, { params }) {
        asset.update(dt, { clip: String(params.clip), rate: Number(params.rate), playing: !!params.playing });
      },
    }),
  };
}
