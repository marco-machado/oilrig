import { describe, expect, it } from 'vitest';
import { defaults, parseValue, type Parameters } from '../../apps/client/src/design-studio/parameters.ts';
import { loadGLB } from '../../apps/client/src/design-studio/portable/glb.ts';

const controls: Parameters = {
  speed: { type: 'range', label: 'Speed', min: 0.1, max: 2, step: 0.1, initial: 1 },
  paint: { type: 'color', label: 'Paint', initial: '#123456' },
  enabled: { type: 'toggle', label: 'Enabled', initial: true },
  mode: { type: 'select', label: 'Mode', initial: 'a', options: [{ value: 'a', label: 'Mode A' }] },
};

describe('Studio controls', () => {
  it('keeps defaults independent and normalizes untrusted URL values', () => {
    const values = defaults(controls);
    values.speed = 0.5;
    expect(defaults(controls).speed).toBe(1);
    expect(parseValue(controls.speed, '0.32')).toBe(0.3);
    expect(parseValue(controls.speed, 'Infinity')).toBe(1);
    expect(parseValue(controls.speed, '-100')).toBe(0.1);
    expect(parseValue(controls.speed, '100')).toBe(2);
    expect(parseValue(controls.paint, 'red')).toBe('#123456');
    expect(parseValue(controls.paint, '#abcdef')).toBe('#abcdef');
    expect(parseValue(controls.mode, 'unknown')).toBe('a');
    expect(parseValue(controls.enabled, 'false')).toBe(false);
  });
});

// A translated triangle, two keys and one second of motion. No external fixture assets.
function triangle(uri?: string) {
  const data = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 2, 0, 0]);
  const json = JSON.stringify({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Panel' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ uri, byteLength: data.byteLength }],
    bufferViews: [[0, 36], [36, 8], [44, 24]].map(([byteOffset, byteLength]) => ({ buffer: 0, byteOffset, byteLength })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 2, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    animations: [{ name: 'Slide', samplers: [{ input: 1, output: 2 }],
      channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }],
  });
  const size = Math.ceil(json.length / 4) * 4;
  const bytes = new ArrayBuffer(size + 28 + data.byteLength);
  new Uint32Array(bytes, 0, 5).set([0x46546c67, 2, bytes.byteLength, size, 0x4e4f534a]);
  new Uint8Array(bytes, 20, size).set(new TextEncoder().encode(json.padEnd(size)));
  new Uint32Array(bytes, size + 20, 2).set([data.byteLength, 0x004e4942]);
  new Float32Array(bytes, size + 28).set(data);
  return bytes;
}

describe('GLB preview', () => {
  it('respects clip timing, pause, and playback speed', async () => {
    const model = await loadGLB(triangle());
    expect(model.animations[0].name).toBe('Slide');
    const panel = model.group.getObjectByName('Panel')!;
    model.update(0.25);
    expect(panel.position.x).toBeCloseTo(0.5);
    model.update(0.25, { playing: false });
    expect(panel.position.x).toBeCloseTo(0.5);
    model.update(0.25, { rate: 2 });
    expect(panel.position.x).toBeCloseTo(1.5);
  });

  it('rejects incomplete files and linked resources before opening them', async () => {
    await expect(loadGLB(triangle().slice(0, 12))).rejects.toThrow('binary glTF');
    await expect(loadGLB(triangle('https://example.invalid/other.bin'))).rejects.toThrow('embed');
  });
});
