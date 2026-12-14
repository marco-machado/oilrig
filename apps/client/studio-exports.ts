import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build, type Plugin } from 'vite';

const source = resolve(import.meta.dirname, 'src/design-studio');
const factories: Record<string, string> = {
  manta: "import { createModel as make } from '@marco.machado/manta';",
  'or-04': "import { or04 as make } from './portable/aircraft.ts';",
  'rescue-vtol': "import { createModel as make } from '@marco.machado/rescue-vtol'; export { createRescueVTOL } from '@marco.machado/rescue-vtol';",
  imported: "import { loadGLB as make } from './portable/glb.ts';",
};
for (const agent of ['skipper', 'courier', 'medusa', 'fiddler', 'heron']) {
  factories[agent] = `import { ${agent} } from './agents/${agent}.ts';
    import { animated } from './portable/agent.ts';
    const make = () => animated(${agent}());`;
}

// Generate actual single-model ES modules. Only the host's Three.js stays external.
// The Studio fills in the current parameters, settings and optional GLB on export.
function entry(id: string) {
  if (id === 'player') return "export { mount } from './portable/player.ts';";
  const imported = id === 'imported';
  return `${factories[id]}
    export const preset = __STUDIO_PRESET__;
    export const settings = __STUDIO_SETTINGS__;
    export const parameters = __STUDIO_PARAMETERS__;
    export ${imported ? 'async ' : ''}function createModel(options = {}) {
      const values = { ...settings, ...options };
      const model = ${imported ? 'await make(Uint8Array.from(atob(__STUDIO_BINARY__), c => c.charCodeAt(0)).buffer)' : 'make()'};
      function update(dt, patch) {
        Object.assign(values, patch);
        model.update(dt, values);
      }
      model.setLayout?.(preset.parts);
      update(0);
      return { ...model, update };
    }`;
}

async function bundle(id: string, watch: (path: string) => void) {
  const virtual = resolve(source, 'studio-export-' + id + '.js');
  const output = await build({
    configFile: false, publicDir: false, logLevel: 'error',
    plugins: [{
      name: 'oilrig:single-model',
      resolveId(path) { if (path === virtual) return path; },
      load(path) { if (path === virtual) return entry(id); },
    }],
    build: {
      write: false, target: 'es2022', minify: false,
      lib: { entry: virtual, formats: ['es'], fileName: id },
      rolldownOptions: {
        external: ['three', 'three/webgpu', 'three/tsl'],
        treeshake: { moduleSideEffects: false },
        output: { codeSplitting: false },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  if (!('output' in result) || result.output.length !== 1 || result.output[0].type !== 'chunk') {
    throw new Error('Expected a single module for ' + id);
  }
  const chunk = result.output[0];
  for (const path of Object.keys(chunk.modules)) if (path !== virtual && path.startsWith('/')) watch(path);
  return chunk.code;
}

/** The offline Studio also needs to work as an exporter with no build server or CDN. */
export function studioExports(): Plugin {
  const virtual = 'virtual:studio-exports';
  return {
    name: 'oilrig:studio-exports',
    resolveId(id) { if (id === virtual) return '\0' + virtual; },
    async load(id) {
      if (id !== '\0' + virtual) return;
      const modules: Record<string, string> = {};
      await Promise.all([...Object.keys(factories), 'player'].map(async key => {
        modules[key] = await bundle(key, path => this.addWatchFile(path));
      }));
      // The pinned Three.js distribution shares core and TSL between entry points.
      // Use bare names so the HTML import map can resolve them even from a file URL.
      const dir = resolve(import.meta.dirname, 'node_modules/three/build');
      for (const [key, filename] of Object.entries({ three: 'three.core.js', 'three/tsl': 'three.tsl.js', 'three/webgpu': 'three.webgpu.js' })) {
        const js = await readFile(resolve(dir, filename), 'utf8');
        modules[key] = js.replaceAll("'./three.core.js'", "'three'").replaceAll("'./three.tsl.js'", "'three/tsl'");
      }
      modules.license = await readFile(resolve(dir, '../LICENSE'), 'utf8');
      return 'export default ' + JSON.stringify(modules);
    },
  };
}
