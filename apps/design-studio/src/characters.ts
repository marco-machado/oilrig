import { Box3, Mesh, Vector3 } from 'three/webgpu';
import type { CharacterModel, Definition } from '@oilrig/model-api';
import type { StudioModel } from './model.ts';
import { createSkipper, definition as skipper } from '@oilrig/skipper';
import { createFiddler, definition as fiddler } from '@oilrig/fiddler';
import { createCourier, definition as courier } from '@oilrig/courier';
import { createMedusa, definition as medusa } from '@oilrig/medusa';
import { createHeron, definition as heron } from '@oilrig/heron';

function character(model: CharacterModel, angle: number): StudioModel {
  const { group } = model;
  group.traverse(part => {
    if (part instanceof Mesh) part.castShadow = part.receiveShadow = true;
  });
  // Fit each camera to both cycles so changing gait never reframes the model.
  const frames = new Map<string, Box3>();
  const angles: Record<string, number> = { body: angle, front: 0, profile: Math.PI / 2, rear: Math.PI };
  for (const [view, yaw] of Object.entries(angles)) {
    group.rotation.set(view === 'body' ? -0.23 : -0.045, yaw, 0, 'YXZ');
    group.quaternion.invert();
    const bounds = new Box3();
    for (const movement of [0, 1]) {
      for (let i = 0; i < 31; i++) {
        const time = i * 8 / 31;
        model.update(0, { time, movement, travelTime: time * movement });
        bounds.expandByObject(group);
      }
    }
    frames.set(view, bounds);
  }
  model.update(0, { time: 0, movement: 0, travelTime: 0 });
  group.quaternion.identity();
  return {
    group,
    update: (dt, { motion }) => model.update(dt, motion),
    frame(view, camera) {
      camera.rotation.set(view === 'body' ? -0.23 : -0.045, angles[view], 0, 'YXZ');
      const bounds = frames.get(view)!;
      const target = bounds.getCenter(new Vector3()).applyQuaternion(camera.quaternion).add(group.position);
      const size = bounds.getSize(new Vector3());
      camera.fov = 28;
      const span = Math.max(size.y, size.x / camera.aspect);
      const distance = 0.5 * size.z + span * 0.56 / Math.tan(camera.fov * Math.PI / 360);
      camera.position.set(0, 0, distance).applyQuaternion(camera.quaternion).add(target);
      return target;
    },
  };
}

function entry(label: string, number: string, definition: Definition, build: () => CharacterModel, angle: number) {
  return {
    ...definition, label, title: label, code: 'CHARACTER · ' + number,
    views: ['body', 'front', 'profile', 'rear'],
    create: () => character(build(), angle),
  };
}

export const characters = [
  entry('Skipper', '01', skipper, createSkipper, 0.52),
  entry('Fiddler', '02', fiddler, createFiddler, -0.44),
  entry('Courier', '03', courier, createCourier, 0.68),
  entry('Medusa', '04', medusa, createMedusa, 0.42),
  entry('Heron', '05', heron, createHeron, 1.05),
];
