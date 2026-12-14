import { BoxGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry, type Object3D } from 'three/webgpu';
import type { Part, XYZ } from '@marco.machado/model-api';

/** Edits the caller's working copy, in reference metres. Helpers stay out of GLB snapshots. */
export function layoutEditor(container: HTMLElement, root: Object3D, parts: Part[], changed: () => void) {
  const layer = new Group();
  layer.userData.modelKitHelper = true;
  layer.visible = false;
  const sphere = new SphereGeometry(0.085, 12, 8);
  const box = new BoxGeometry();
  const selected = new MeshBasicMaterial({ color: 0xff6821, depthTest: false, depthWrite: false, transparent: true });
  const other = new MeshBasicMaterial({ color: 0x10cfdf, depthTest: false, depthWrite: false, transparent: true, opacity: 0.75 });
  const wire = selected.clone();
  wire.wireframe = true;
  const markers = parts.map(part => {
    const mesh = new Mesh(part.size ? box : sphere, other);
    mesh.renderOrder = 100;
    layer.add(mesh);
    return mesh;
  });
  root.add(layer);
  const panel = document.createElement('details');
  panel.className = 'physical-layout';
  const title = document.createElement('summary');
  title.textContent = 'Physical layout';
  const chooser = document.createElement('select');
  chooser.setAttribute('aria-label', 'Physical part');
  parts.forEach((part, i) => chooser.add(new Option(part.kind + ' · ' + part.id, String(i))));
  const grid = document.createElement('div');
  panel.append(title, chooser, grid);
  container.replaceChildren(panel);
  function sync(scale: number) {
    layer.scale.setScalar(scale);
    markers.forEach((mesh, i) => {
      const part = parts[i];
      mesh.position.fromArray(part.position);
      if (part.size) mesh.scale.fromArray(part.size);
      mesh.material = part.size ? wire : i === chooser.selectedIndex ? selected : other;
      mesh.visible = !part.size || i === chooser.selectedIndex;
    });
  }
  function fields() {
    grid.replaceChildren();
    const part = parts[chooser.selectedIndex];
    function row(label: string, values: XYZ, min: number) {
      const legend = document.createElement('span');
      legend.textContent = label + ' (m)';
      grid.append(legend);
      for (const [index, axis] of ['X', 'Y', 'Z'].entries()) {
        const wrapper = document.createElement('label');
        wrapper.textContent = axis;
        const input = document.createElement('input');
        input.type = 'number';
        input.step = 'any';
        input.min = String(min);
        input.max = '10000';
        input.value = String(Number(values[index].toFixed(6)));
        input.setAttribute('aria-label', label + ' ' + axis);
        input.oninput = () => {
          if (!input.value || !input.validity.valid) return;
          values[index] = input.valueAsNumber;
          changed();
        };
        input.onchange = () => { input.value = String(values[index]); };
        wrapper.append(input);
        grid.append(wrapper);
      }
    }
    row('Position', part.position, -10000);
    if (part.size) row('Size', part.size, 0.001);
    sync(layer.scale.x);
  }
  chooser.onchange = fields;
  panel.ontoggle = () => { layer.visible = panel.open; };
  fields();
  return {
    sync, fields,
    hide() { panel.open = false; layer.visible = false; },
    dispose() {
      layer.removeFromParent();
      for (const resource of [sphere, box, selected, other, wire]) resource.dispose();
      panel.remove();
    },
  };
}
