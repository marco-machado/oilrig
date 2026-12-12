import type { Entry } from './catalog.ts';
import type { StudioModel } from './model.ts';
import { defaults, parameterForm, type Values } from './parameters.ts';
import { encodeGLB, importedEntry } from './glb.ts';
import { portableFile } from './portable/files.ts';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

function download(blob: Blob, filename: string) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function modelTools(onImport: (item: Entry) => void, changed: (key: string) => void) {
  const stage = $('#stage');
  const status = $('#file-status');
  const file = $<HTMLInputElement>('#glb-file');
  const actions = document.querySelectorAll<HTMLButtonElement>('[data-export], #import-glb');
  const panels = ['parameters', 'export'];
  let busy = false;
  let timeout = 0;
  let refresh = () => {};
  function open(active?: string) {
    for (const name of panels) {
      $('#' + name + '-open').setAttribute('aria-expanded', String(name === active));
      $('#' + name + '-panel').hidden = name !== active;
    }
  }
  for (const name of panels) {
    $('#' + name + '-open').onclick = () => open($('#' + name + '-panel').hidden ? name : undefined);
  }
  document.addEventListener('pointerdown', event => {
    // Leave room for the inspector while the user orbits or zooms.
    if (event.target instanceof HTMLCanvasElement && !$('#parameters-panel').hidden) return;
    if (!(event.target as Element).closest('.model-tools')) open();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') open();
  });
  async function run(message: string, action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    open();
    clearTimeout(timeout);
    status.hidden = false;
    status.textContent = message;
    for (const button of actions) button.disabled = true;
    try {
      await action();
      status.hidden = true;
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Unable to process this model.';
      timeout = window.setTimeout(() => { status.hidden = true; }, 6500);
    } finally {
      busy = false;
      for (const button of actions) button.disabled = false;
    }
  }
  const load = (source: File) => run('Opening local GLB…', async () => {
    if (!/\.glb$/i.test(source.name)) throw new Error('Choose a self-contained .glb file.');
    onImport(await importedEntry(source));
  });
  $('#import-glb').onclick = () => file.click();
  file.onchange = () => {
    if (file.files?.[0]) void load(file.files[0]);
    file.value = '';
  };
  const hint = $('#drop-hint');
  stage.ondragover = event => {
    event.preventDefault();
    if (event.dataTransfer?.types.includes('Files')) hint.hidden = false;
  };
  stage.ondragleave = event => {
    if (!stage.contains(event.relatedTarget as Node | null)) hint.hidden = true;
  };
  stage.ondrop = event => {
    event.preventDefault();
    hint.hidden = true;
    if (event.dataTransfer?.files[0]) void load(event.dataTransfer.files[0]);
  };
  return {
    refresh: () => refresh(),
    select(item: Entry, model: StudioModel, values: Values) {
      open();
      $('#remove-glb').hidden = !model.glb;
      $('#parameters-open').hidden = !Object.keys(model.parameters).length;
      refresh = parameterForm($('#fields'), model.parameters, values, changed);
      $('#parameters-reset').onclick = () => {
        Object.assign(values, defaults(model.parameters));
        changed('reset');
      };
      $('[data-export="glb"] span').textContent = model.glb
        ? 'Save the original file with its embedded assets and animation clips.'
        : 'Visible geometry and standard materials at this instant. Custom shaders and logic are omitted.';
      $('[data-export="js"] span').textContent = model.glb
        ? 'Async Three.js loader with the original GLB embedded.'
        : 'Live model factory with your settings. Requires Three.js.';
      for (const button of actions) {
        const kind = button.dataset.export;
        if (!kind) continue;
        button.onclick = () => run('Preparing ' + kind.toUpperCase() + '…', async () => {
          const base = model.glb ? item.title.replace(/[^\w.-]+/g, '-').slice(0, 90) || 'model' : item.id;
          const blob = kind === 'glb'
            ? new Blob([model.glb ?? await encodeGLB(model.group)], { type: 'model/gltf-binary' })
            : await portableFile(item, model, { ...values }, kind === 'html');
          download(blob, base + '.' + kind);
        });
      }
    },
  };
}
