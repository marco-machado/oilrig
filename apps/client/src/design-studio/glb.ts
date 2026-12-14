import { Box3, Group, Vector3 } from 'three/webgpu';
import { release } from '@marco.machado/design-studio';
export { encodeGLB } from '@marco.machado/design-studio';
import { DIMS } from '@oilrig/shared';
import type { Entry } from './catalog.ts';
import { loadGLB } from './portable/glb.ts';
import type { Parameters } from './parameters.ts';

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
