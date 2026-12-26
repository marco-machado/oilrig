import { expect, it } from 'vitest';
import { Mesh, PerspectiveCamera, Vector3, type Object3D } from 'three/webgpu';
import { axes, fitDistance, place } from '../../apps/design-studio/src/framing.ts';
import { createParticleEffectsModel } from '../../apps/design-studio/src/environment.ts';
import { createPlatformModel } from '../../apps/design-studio/src/world.ts';

function points(root: Object3D) {
  const found: Vector3[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const { position } = node.geometry.attributes;
    for (let i = 0; i < position.count; i++) found.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld));
  });
  return found;
}

it('frames every platform view on wide and portrait screens, inside the stage’s shadows and short of its fog', () => {
  const model = createPlatformModel();
  const all = points(model.group);
  // The stage at scale 1 has shadows out to 9 m and fog from 30 m.
  expect(Math.max(...all.map(p => p.length()))).toBeLessThan(9 * model.stageScale!);
  const above = all.filter(p => p.y >= 0);
  const subjects = {
    platform: above, front: above, top: above,
    elevator: points(model.group.getObjectByName('lift')!),
    jacket: points(model.group.getObjectByName('jacket')!),
  };
  for (const [view, subject] of Object.entries(subjects)) {
    expect(subject.length, view).toBeGreaterThan(100);
    for (const aspect of [16 / 9, 390 / 600]) {
      const camera = new PerspectiveCamera(37, aspect, 0.06 * model.stageScale!, 4000);
      const target = model.frame(view, camera)!;
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      expect(camera.position.distanceTo(target), view).toBeLessThan(30 * model.stageScale!);
      let widest = 0;
      for (const p of subject) {
        const { x, y, z } = p.clone().project(camera);
        widest = Math.max(widest, Math.abs(x), Math.abs(y));
        expect(Math.abs(z)).toBeLessThan(1);
      }
      expect(widest, view).toBeLessThan(1);
      expect(widest, view).toBeGreaterThan(0.6);
    }
  }
  // Only the jacket view looks up from under the floor, which is drawn from above alone.
  const camera = new PerspectiveCamera();
  for (const view of Object.keys(subjects)) {
    model.frame(view, camera);
    expect(camera.position.y < 0, view).toBe(view === 'jacket');
  }
  model.dispose!();
});

it('keeps north up in a view from above that is not quite straight', () => {
  for (const drift of [0, 1e-16, 1e-9, 1e-4]) {
    for (const y of [1, -1]) {
      const { right, up } = axes(new Vector3(drift, y, 0).normalize());
      expect(right.distanceTo(new Vector3(y, 0, 0)), `${drift}`).toBeLessThan(1e-3);
      expect(up.distanceTo(new Vector3(0, 0, -1)), `${drift}`).toBeLessThan(1e-3);
    }
  }
});

it('fits a view for the way its camera is turned', () => {
  // Long from north to south: with east at the top it lies across the wide picture and needs less room.
  const corners = [-1, 1].flatMap(x => [-4, 4].map(z => new Vector3(x, 0, z)));
  const above = new Vector3(0, 1, 0), east = new Vector3(1, 0, 0), target = new Vector3();
  const camera = new PerspectiveCamera(37, 2, 0.1, 100);
  const north = fitDistance(corners, target, above, camera, 1);
  const turned = fitDistance(corners, target, above, camera, 1, east);
  expect(turned).toBeLessThan(north);
  place(camera, target, above, turned, east);
  camera.updateMatrixWorld();
  const edges = corners.map(p => p.clone().project(camera)).flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]);
  expect(Math.max(...edges)).toBeCloseTo(1);
});

it('stands the viewer in the rain, clear of the spray except to look at it, and frames the whole ring', () => {
  const model = createParticleEffectsModel();
  // The puffs reach 12.6 m out, where the last of them fade.
  const ring = Array.from({ length: 24 }, (_, i) => new Vector3(Math.cos(i * Math.PI / 12), 0, Math.sin(i * Math.PI / 12)).multiplyScalar(12.6));
  for (const aspect of [16 / 9, 390 / 600]) {
    for (const view of ['effects', 'rain', 'splashes', 'spray']) {
      const camera = new PerspectiveCamera(37, aspect, 0.06 * model.stageScale!, 4000);
      const target = model.frame(view, camera)!;
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      expect(camera.position.y, view).toBeGreaterThan(1);
      expect(camera.position.length(), view).toBeGreaterThan(15);
      // Splashes reach 20 m from the camera and streaks 17: what a view is about is closer.
      if (view === 'rain' || view === 'splashes') expect(camera.position.distanceTo(target), view).toBeLessThan(10);
      if (view === 'spray') for (const p of ring) {
        const { x, y } = p.clone().project(camera);
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(1);
      }
    }
  }
  model.dispose!();
});
