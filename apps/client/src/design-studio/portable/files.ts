import type { Entry } from '../catalog.ts';
import type { StudioModel } from '../model.ts';
import type { Values } from '../parameters.ts';
import html from './player.html?raw';

function base64(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(binary);
}

export async function portableFile(item: Entry, model: StudioModel, values: Values, standalone: boolean) {
  const { default: modules } = await import('virtual:studio-exports');
  const template = modules[item.id];
  if (!template) throw new Error('This model has no portable factory.');
  const data: Record<string, unknown> = {
    SETTINGS: values, PARAMETERS: model.parameters,
    BINARY: model.glb ? base64(new Uint8Array(model.glb)) : '',
  };
  // Substitute once so filenames and animation names are always data, never code.
  const js = template.replace(/__STUDIO_(SETTINGS|PARAMETERS|BINARY)__/g, (_, key) => JSON.stringify(data[key]));
  const notice = '/* Three.js and its addons\n' + modules.license + '*/\n';
  if (!standalone) return new Blob([notice, js], { type: 'text/javascript' });

  const imports: Record<string, string> = {};
  for (const id of ['three', 'three/webgpu', 'three/tsl', 'player', 'model']) {
    const source = id === 'model' ? js : modules[id];
    imports[id] = 'data:text/javascript;base64,' + base64(new TextEncoder().encode(source));
  }
  const title = item.title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const page = html.replace('MODEL_IMPORTS', () => JSON.stringify({ imports }))
    .replace('MODEL_LICENSE', () => modules.license).replaceAll('MODEL_TITLE', () => title);
  return new Blob([page], { type: 'text/html' });
}
