import { mountStudio } from '@marco.machado/design-studio';
import * as manta from '@marco.machado/manta';
import * as rescue from '@marco.machado/rescue-vtol';
import { Group, Mesh, MeshStandardMaterial, TorusKnotGeometry } from 'three';

const studio = await mountStudio(document.querySelector<HTMLElement>('#studio')!, [
  { ...manta.definition, label: 'Manta', createModel: manta.createModel },
  { ...rescue.definition, label: 'Rescue VTOL', createModel: rescue.createModel },
  {
    id: 'knot', version: '1.0.0', label: 'Local example',
    parameters: {
      speed: { type: 'range', label: 'Spin', min: 0, max: 3, step: 0.1, initial: 0.5, unit: ' rad/s' },
      paint: { type: 'color', label: 'Color', initial: '#e4572e' },
    },
    createModel() {
      const group = new Group();
      const material = new MeshStandardMaterial({ metalness: 0.6, roughness: 0.34 });
      const knot = new Mesh(new TorusKnotGeometry(1, 0.3, 192, 32), material);
      group.add(knot);
      return { group, update(dt, values) {
        knot.rotation.y += dt * Number(values.speed);
        material.color.set(String(values.paint));
      } };
    },
  },
]);

window.addEventListener("pagehide", event => { if (!event.persisted) studio.dispose(); });
