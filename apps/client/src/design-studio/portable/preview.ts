import { configuredModule, sandboxPreview } from '@marco.machado/design-studio';
import type { Values } from '@marco.machado/model-api';

export async function previewModule(file: File, download: (blob: Blob, name: string) => void) {
  if (file.size > 32 * 1024 * 1024) throw new Error('Choose a module under 32 MB.');
  const { default: modules } = await import('virtual:studio-exports');
  const source = await file.text();
  const dialog = document.createElement('dialog');
  dialog.className = 'live-preview';
  dialog.innerHTML = `<div><strong>Isolated preview</strong><span></span>
    <button disabled>Save JavaScript</button><button>Close</button></div><section></section>`;
  dialog.querySelector('span')!.textContent = file.name;
  const [save, close] = dialog.querySelectorAll('button');
  let settings: Values = {};
  save.onclick = () => download(new Blob([configuredModule(source, settings)], { type: 'text/javascript' }),
    file.name.replace(/\.m?js$/i, '') + '.configured.js');
  close.onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
  const dispose = sandboxPreview(dialog.querySelector('section')!, source, modules, values => {
    settings = values;
    save.disabled = false;
  });
  dialog.onclose = () => {
    dispose();
    dialog.remove();
  };
}
