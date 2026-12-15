import type { Values } from '@marco.machado/model-api';

/** Already bundled ES modules. All imports must resolve through the supplied map. */
export interface Runtime {
  three: string;
  'three/webgpu': string;
  'three/tsl': string;
  player: string;
}

function moduleURL(source: string) {
  const bytes = new TextEncoder().encode(source);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return 'data:text/javascript;base64,' + btoa(binary);
}

export function importMap(runtime: Runtime, source: string) {
  const imports: Record<string, string> = { model: moduleURL(source) };
  for (const id of ['three', 'three/webgpu', 'three/tsl', 'player'] as const) imports[id] = moduleURL(runtime[id]);
  return JSON.stringify({ imports });
}

/** Decode only flat controls. Keep the guard independent of browser APIs for testing. */
export function previewSettings(message: unknown): Values | undefined {
  if (typeof message !== 'string' || message.length > 32768) return;
  let data;
  try { data = JSON.parse(message); } catch { return; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  for (const [key, value] of Object.entries(data)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) || key === 'constructor' ||
        !(typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value))) return;
  }
  return data;
}

/** The parent accepts bounded primitive settings only. It never runs the module or
 * interprets HTML, filesystem requests, download commands or URLs from the child. */
export function sandboxPreview(host: HTMLElement, source: string, runtime: Runtime, ready: (values: Values) => void) {
  const frame = document.createElement('iframe');
  frame.title = 'Isolated model preview';
  frame.referrerPolicy = 'no-referrer';
  frame.setAttribute('sandbox', 'allow-scripts');
  const nonce = crypto.getRandomValues(new Uint32Array(4)).join('');
  function receive(event: MessageEvent) {
    if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== 'null') return;
    const settings = previewSettings(event.data);
    if (settings) ready(settings);
  }
  window.addEventListener('message', receive);
  frame.srcdoc = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' data:; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'">
<style>
body{margin:0;overflow:hidden;background:#e9efef;color:#193436;font:14px system-ui}
canvas{display:block;touch-action:none}details,button{position:absolute;top:10px;padding:10px;border-radius:6px;background:#fff;border:none}
button{left:10px}details{right:10px;max-height:80vh;overflow:auto}summary,button{cursor:pointer}
label{display:grid;grid-template-columns:1fr auto;gap:6px;padding:8px;max-width:65vw}input[type=range]{grid-column:1/-1;width:100%}
p{position:absolute;inset:35% 10%;text-align:center;overflow-wrap:anywhere}body[data-ready] p{display:none}
</style>
<body><button>Reset view</button><details open><summary>Parameters</summary><div id="fields"></div></details>
<p>Opening live model…</p>
<script type="importmap" nonce="${nonce}">${importMap(runtime, source)}</script>
<script type="module" nonce="${nonce}">
try {
  const { mount } = await import('player');
  const { createModel, parameters = {}, settings = {} } = await import('model');
  if (typeof createModel !== 'function') throw new Error('The module must export createModel().');
  const values = { ...Object.fromEntries(Object.entries(parameters).map(([key, p]) => [key, p.initial])), ...settings };
  const model = await createModel(values);
  if (!model?.group?.isObject3D) throw new Error('Expected a Three.js group.');
  await mount(model, parameters, values);
  const send = () => parent.postMessage(JSON.stringify(values), '*');
  document.querySelector('#fields').addEventListener('input', send);
  send();
} catch (error) {
  document.querySelector('p').textContent = 'Could not open model. ' + String(error.message).slice(0, 220);
}
</script>`;
  host.replaceChildren(frame);
  return () => {
    window.removeEventListener('message', receive);
    frame.remove();
  };
}

/** Wrap an external single-file module without parsing or modifying its source. */
export function configuredModule(source: string, values: Values) {
  return `import * as original from "${moduleURL(source)}";
export const parameters = original.parameters ?? {};
export const settings = JSON.parse(${JSON.stringify(JSON.stringify(values))});
export const preset = original.preset && { ...original.preset, parameters: settings };
export function createModel(options = {}) { return original.createModel({ ...settings, ...options }); }
`;
}
