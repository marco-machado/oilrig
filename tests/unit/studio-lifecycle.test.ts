import { expect, it, vi } from 'vitest';
import { BufferGeometry, Group, Mesh, MeshStandardNodeMaterial, Texture } from 'three/webgpu';
import { texture } from 'three/tsl';
import { previewSettings } from '../../apps/design-studio/src/portable/sandbox.ts';
import { release } from '../../apps/design-studio/src/release.ts';

it('releases shared geometry, materials and TSL textures once and detaches the instance', () => {
  const group = new Group();
  new Group().add(group);
  const geometry = new BufferGeometry();
  const surface = new Texture(), display = new Texture();
  const material = new MeshStandardNodeMaterial({ map: surface });
  material.emissiveNode = texture(display).rgb;
  group.add(new Mesh(geometry, material), new Mesh(geometry, [material]));
  const disposals = [geometry, surface, display, material].map(resource => vi.spyOn(resource, 'dispose'));
  release(group);
  expect(group.parent).toBeNull();
  for (const spy of disposals) expect(spy).toHaveBeenCalledTimes(1);
});

it('accepts bounded primitive settings only from the preview message decoder', () => {
  const controls = { paint: '#ffffff', speed: 0.5, run: false };
  expect(previewSettings(JSON.stringify(controls))).toEqual(controls);
  for (const input of [controls, '!', '[]', 'null', '{"constructor":0}', '{"__proto__":1}',
    '{"x":1e900}', '{"x":[]}', '{"x":{}}', '{"x":null}', JSON.stringify({ value: 'x'.repeat(32768) })]) {
    expect(previewSettings(input)).toBeUndefined();
  }
});
