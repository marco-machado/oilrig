import { defaults, preset, type Part, type Values } from '@oilrig/model-api';
import { layoutEditor } from './layout.ts';
import { parameterForm } from './parameters.ts';
import { encodeGLB } from './snapshot.ts';
import { previewModule } from './portable/preview.ts';
import type { Entry } from './catalog.ts';
import type { StudioModel } from './model.ts';
import { importedEntry } from './glb.ts';
import { portableFile } from './portable/files.ts';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

function download(blob: Blob, filename: string) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function modelTools(onImport: (item: Entry) => void, onPreset: (input: { model?: string }) => void, changed: (key: string) => void) {
  const stage = $('#stage');
  const status = $('#file-status');
  const file = $<HTMLInputElement>('#glb-file');
  const actions = document.querySelectorAll<HTMLButtonElement>('[data-export], #import-glb');
  const panels = ['parameters', 'export'];
  const events = new AbortController();
  let busy = false;
  let timeout = 0;
  let layout: ReturnType<typeof layoutEditor> | undefined;
  let refresh = () => {};
  function open(active?: string) {
    if (active !== 'parameters') layout?.hide();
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
  }, { signal: events.signal });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') open();
  }, { signal: events.signal });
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
  const load = (source: File) => run('Opening local file…', async () => {
    if (/\.json$/i.test(source.name)) {
      if (source.size > 1024 * 1024) throw new Error('Expected a preset smaller than 1 MB.');
      return onPreset(JSON.parse(await source.text()));
    }
    if (/\.m?js$/i.test(source.name)) return previewModule(source, download);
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
    dispose() {
      events.abort();
      clearTimeout(timeout);
      layout?.dispose();
      document.querySelector<HTMLDialogElement>('.live-preview')?.close();
    },
    refresh: () => refresh(),
    select(item: Entry, model: StudioModel, values: Values, parts: Part[]) {
      open();
      $('#remove-glb').hidden = !model.glb;
      $('#parameters-open').hidden = !Object.keys(item.parameters).length;
      $('[data-export="json"]').hidden = !!model.glb;
      $('[data-export="glb"]').hidden = !!model.shaderOnly;
      layout?.dispose();
      layout = parts.length ? layoutEditor($('#layout-editor'), model.group, parts, () => changed('layout')) : undefined;
      const controls = parameterForm($('#fields'), item.parameters, values, changed);
      refresh = () => {
        controls();
        layout?.sync(model.layoutScale?.(values) ?? 1);
      };
      $('#parameters-reset').onclick = () => {
        Object.assign(values, defaults(item.parameters));
        parts.splice(0, parts.length, ...preset(item).parts);
        layout?.fields();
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
          if (kind === 'json') {
            const data = preset(item, values, parts);
            download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), base + '.preset.json');
            return;
          }
          const blob = kind === 'glb'
            ? new Blob([model.glb ?? await encodeGLB(model.group)], { type: 'model/gltf-binary' })
            : await portableFile(item, model, { ...values }, kind === 'html', preset(item, values, parts));
          download(blob, base + '.' + kind);
        });
      }
    },
  };
}
