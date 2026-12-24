import { once } from '@oilrig/model-api';
import { Group, InstancedMesh, Mesh, type BufferGeometry, type Material, type Object3D } from 'three/webgpu';

/** Several meshes may share a resource in the tree: each is released once. */
function release(root: Object3D, owns: (material: Material) => boolean) {
  const resources = new Set<Material | BufferGeometry>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    resources.add(node.geometry);
    for (const material of [node.material].flat()) if (owns(material)) resources.add(material);
    if (node instanceof InstancedMesh) node.dispose();
  });
  root.removeFromParent();
  for (const resource of resources) resource.dispose();
}

/** For a tree that owns its geometry and its materials, but for those it borrowed. */
export const disposeTree = (root: Object3D, borrowed?: ReadonlySet<Material>) => release(root, material => !borrowed?.has(material));

/** For a tree whose finishes all belong to somebody else. */
export const disposeGeometry = (root: Object3D) => release(root, () => false);

/**
 * The `dispose` of a factory whose tree wears borrowed finishes: it releases the geometry and what
 * the factory made for itself, once. The rest stays with its owner, who may dispose it first.
 */
export const disposal = (root: Object3D, made: ReadonlyArray<{ dispose(): void }> = []) => once(() => {
  disposeGeometry(root);
  for (const it of made) it.dispose();
});

type Values = Record<string, number | boolean | string>;
type Visual = {
  group: Object3D;
  update?(dt: number, values: Values): void;
  dispose(): void;
};

/** Retain edits between calls. Only construction parameters replace the child tree. */
export function visualModel(
  definition: { id: string; parameters: Record<string, { initial: Values[string] }> },
  options: Values,
  rebuildKeys: readonly string[],
  build: (values: Values) => Visual,
) {
  const values: Values = Object.fromEntries(Object.entries(definition.parameters).map(([k, p]) => [k, p.initial]));
  Object.assign(values, options);
  const group = new Group();
  group.name = definition.id;
  let child = build(values);
  group.add(child.group);
  let disposed = false;
  function update(dt: number, patch: Values = {}) {
    if (disposed) return;
    const changed = rebuildKeys.some(key => Object.hasOwn(patch, key) && values[key] !== patch[key]);
    Object.assign(values, patch);
    if (changed) {
      const replacement = build(values);
      group.remove(child.group);
      child.dispose();
      child = replacement;
      group.add(child.group);
    }
    child.update?.(dt, values);
  }
  update(0);
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    group.remove(child.group);
    child.dispose();
  }
  return { group, update, dispose };
}
