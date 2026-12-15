import { BufferGeometry, InstancedMesh, Line, Material, Mesh, Points,
  Skeleton, SkinnedMesh, Texture, type Object3D } from 'three/webgpu';
/** Release an exclusively owned object tree. Shared assets need a custom disposer. */
export function release(root: Object3D) {
  root.removeFromParent();
  const resources = new Set<Material | BufferGeometry | Texture | Skeleton>();
  root.traverse(node => {
    if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
    resources.add(node.geometry);
    if (node instanceof InstancedMesh) node.dispose();
    if (node instanceof SkinnedMesh) resources.add(node.skeleton);
    for (const mat of [node.material].flat()) {
      resources.add(mat);
      for (const prop of Object.values(mat)) {
        if (prop instanceof Texture) resources.add(prop);
        // TSL node materials can keep the instrument canvas in a texture node.
        if (prop && typeof prop === 'object' && 'isNode' in prop && 'traverse' in prop && typeof prop.traverse === 'function') prop.traverse((node: { value?: unknown }) => {
          if (node.value instanceof Texture) resources.add(node.value);
        });
      }
    }
  });
  for (const resource of resources) {
    if (resource instanceof Texture && typeof ImageBitmap !== 'undefined' && resource.image instanceof ImageBitmap) resource.image.close();
    resource.dispose();
  }
}
