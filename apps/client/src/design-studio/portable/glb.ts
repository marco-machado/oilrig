import { AnimationMixer, LoadingManager } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Parse a self-contained GLB. A local preview must never request sidecar files. */
export async function loadGLB(bytes: ArrayBuffer) {
  const header = new DataView(bytes);
  if (bytes.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67 ||
      header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength ||
      header.getUint32(16, true) !== 0x4e4f534a || header.getUint32(12, true) > bytes.byteLength - 20) {
    throw new Error('Choose a valid binary glTF 2.0 file (.glb).');
  }
  // The loader can recover from missing images. Reject linked assets up front so
  // a successful preview also guarantees the file can be carried offline.
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, header.getUint32(12, true))));
  for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (resource.uri !== undefined && !/^data:/i.test(resource.uri)) {
      throw new Error('GLB files must embed all buffers and images.');
    }
  }
  const manager = new LoadingManager();
  manager.setURLModifier(url => {
    if (!url.startsWith('blob:') && !url.startsWith('data:')) throw new Error('GLB files must embed all buffers and images.');
    return url;
  });
  const { scene: group, animations } = await new GLTFLoader(manager).parseAsync(bytes, '');
  if (!group) throw new Error('The GLB contains no scene.');
  // Keep imported lighting out of the host scene.
  for (const light of group.getObjectsByProperty('isLight', true)) light.removeFromParent();
  const mixer = new AnimationMixer(group);
  let current = -1;
  function update(dt: number, { clip = '0', playing = true, rate = 1 } = {}) {
    if (!animations.length) return;
    const next = animations[Number(clip)] ? Number(clip) : 0;
    if (current !== next) {
      mixer.stopAllAction();
      mixer.clipAction(animations[next]).reset().play();
      current = next;
    }
    mixer.update(playing ? dt * rate : 0);
  }
  return { group, animations, update };
}
