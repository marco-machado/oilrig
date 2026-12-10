import { Box3, Group, Mesh, Vector3 } from 'three/webgpu';
import { DIMS } from '@oilrig/shared';
import type { StudioModel } from '../catalog.ts';
import { heron } from './heron.ts';
import { medusa } from './medusa.ts';
import { skipper } from './skipper.ts';
import { courier } from './courier.ts';
import { fiddler } from './fiddler.ts';

interface Rig {
  body: Group;
  pose: NonNullable<StudioModel['pose']>;
}

function agent({ body, pose }: Rig, angle: number): StudioModel {
  const group = new Group();
  body.traverse(part => {
    if (part instanceof Mesh) part.castShadow = part.receiveShadow = true;
  });
  // Fit each camera to both cycles so changing gait never reframes the model.
  group.add(body);
  const frames = new Map<string, Box3>();
  const angles: Record<string, number> = { body: angle, front: 0, profile: Math.PI / 2, rear: Math.PI };
  for (const [view, yaw] of Object.entries(angles)) {
    group.rotation.set(view === 'body' ? -0.23 : -0.045, yaw, 0, 'YXZ');
    group.quaternion.invert();
    const bounds = new Box3();
    for (const movement of [0, 1]) {
      for (let i = 0; i < 31; i++) {
        const time = i * 8 / 31;
        pose(time, movement, time * movement);
        bounds.expandByObject(group);
      }
    }
    frames.set(view, bounds);
  }
  pose(0, 0, 0);
  group.quaternion.identity();
  group.position.set(...DIMS.DRONE.pad);
  return {
    group, pose,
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

function entry(label: string, number: string, build: () => Rig, angle: number) {
  return {
    id: label.toLowerCase(), label, title: label, code: 'AI AGENT · ' + number,
    views: ['body', 'front', 'profile', 'rear'],
    create: () => agent(build(), angle),
  };
}

export const agents = [
  entry('Skipper', '01', skipper, 0.52),
  entry('Fiddler', '02', fiddler, -0.44),
  entry('Courier', '03', courier, 0.68),
  entry('Medusa', '04', medusa, 0.42),
  entry('Heron', '05', heron, 1.05),
];
