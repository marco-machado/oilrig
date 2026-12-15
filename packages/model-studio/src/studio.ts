import { preset, Registry, type Definition, type Preset, type Values } from '@marco.machado/model-api';
import { mount, type Instance } from './player.ts';
import { encodeGLB } from './snapshot.ts';
import { release } from './release.ts';
import { layoutEditor } from './layout.ts';

export interface StudioEntry extends Definition {
  label?: string;
  createModel(options: Values): Instance | Promise<Instance>;
  /** Mapping from reference metres to the local transform of this model's root. */
  layoutScale?(values: Values): number;
}

/** A complete model inspector for a host-owned element. All registered factories are trusted. */
export async function mountStudio(container: HTMLElement, entries: readonly StudioEntry[]) {
  const registry = new Registry(entries);
  if (!entries.length) throw new Error('Register at least one model.');
  const shell = document.createElement('div');
  shell.style.cssText = 'display:block;width:100%;height:100%';
  const dom = shell.attachShadow({ mode: 'open' });
  dom.innerHTML = `<style>
    *{box-sizing:border-box}main{height:100%;display:grid;grid-template-rows:auto 1fr;background:#eef1ee;
      color:#1b3437;font:14px system-ui;container-type:inline-size}
    header,article{display:flex;gap:8px;align-items:center;padding:10px;background:#fafaf6;flex-wrap:wrap}
    article{padding:0;align-items:stretch;gap:0;min-height:0;flex-wrap:nowrap}
    section{flex:1;min-width:0;min-height:0;overflow:hidden;background:radial-gradient(#f6f6f1,#b9c6c8)}
    canvas{display:block;touch-action:none}aside{width:260px;overflow:auto;padding:14px}
    summary,button,select{cursor:pointer}summary{font-weight:600;margin:8px 0}
    select,button,input{font:inherit;color:inherit;accent-color:#087475;max-width:100%;min-width:0}
    select,button{padding:6px 10px;border:1px solid #adc2c1;border-radius:5px;background:white}
    header select{margin-right:auto}label{display:grid;grid-template-columns:1fr auto;gap:7px;padding:12px 0;border-top:1px solid #c9d4d0}
    input[type=range]{grid-column:1/-1;width:100%}details div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
    details span{grid-column:1/-1;margin-top:8px}details label{display:block;border:0;padding:0}details input{width:100%}
    output{color:#913427} @container(max-width:650px){article{flex-direction:column}aside{width:100%;height:35%}}
  </style><main><header><select aria-label="Model"></select><button>Reset view</button>
  <button>Open preset</button><input type="file" accept=".json" hidden><button>Save preset</button>
  <button>Export GLB</button><output></output></header>
  <article><section></section><aside><div id="layout"></div><div id="fields"></div></aside></article></main>`;
  container.append(shell);
  const chooser = dom.querySelector('select')!;
  for (const entry of entries) chooser.add(new Option(entry.label ?? entry.id, entry.id));
  const [reset, open, save, glb] = dom.querySelectorAll('button');
  const file = dom.querySelector('input')!;
  const status = dom.querySelector('output')!;
  const viewport = dom.querySelector('section')!;
  const fields = dom.querySelector<HTMLElement>('#fields')!;
  let current: Preset;
  let model: Instance;
  let view: Awaited<ReturnType<typeof mount>> | undefined;
  let editor: ReturnType<typeof layoutEditor> | undefined;
  let busy = false;
  let disposed = false;
  function cleanup() {
    editor?.dispose();
    editor = undefined;
    if (view) {
      view.dispose();
      view = undefined;
      if (!model.dispose) release(model.group);
    }
  }
  async function load(input: unknown) {
    if (busy || disposed) throw new Error('Studio is unavailable.');
    const { definition, preset: next } = registry.resolve(input);
    busy = true;
    chooser.disabled = open.disabled = save.disabled = glb.disabled = true;
    try {
      const instance = await definition.createModel({ ...next.parameters });
      if (disposed) {
        if (instance.dispose) instance.dispose(); else release(instance.group);
        return;
      }
      cleanup();
      current = next;
      model = instance;
      chooser.value = current.model;
      const sync = () => editor?.sync(definition.layoutScale?.(current.parameters) ?? 1);
      try {
        model.setLayout?.(current.parts);
        view = await mount(model, definition.parameters, current.parameters, { viewport, reset, fields, onChange: sync });
      } catch (error) {
        if (model.dispose) model.dispose(); else release(model.group);
        throw error;
      }
      if (disposed) { cleanup(); return; }
      if (current.parts.length) {
        editor = layoutEditor(dom.querySelector('#layout')!, model.group, current.parts, () => {
          model.setLayout?.(current.parts);
          sync();
        });
        sync();
      }
      status.textContent = '';
    } finally {
      chooser.disabled = open.disabled = save.disabled = glb.disabled = busy = false;
    }
  }
  function report(error: unknown) {
    status.textContent = String(error);
    if (current) chooser.value = current.model;
  }
  function snapshot() {
    return registry.resolve(current).preset;
  }
  function download(blob: Blob, filename: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  chooser.onchange = () => void load(preset(registry.get(chooser.value))).catch(report);
  open.onclick = () => file.click();
  file.onchange = async () => {
    try {
      const source = file.files?.[0];
      if (source && source.size > 1024 * 1024) throw new Error('Choose a preset smaller than 1 MB.');
      if (source) await load(JSON.parse(await source.text()));
    } catch (error) { report(error); }
    file.value = '';
  };
  save.onclick = () => download(new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' }), current.model + '.preset.json');
  glb.onclick = async () => {
    const filename = current.model + '.glb';
    try { download(new Blob([await encodeGLB(model.group)], { type: 'model/gltf-binary' }), filename); }
    catch (error) { report(error); }
  };
  function dispose() {
    disposed = true;
    cleanup();
    shell.remove();
  }
  try { await load(preset(entries[0])); }
  catch (error) { dispose(); throw error; }
  return { load, snapshot, dispose };
}
