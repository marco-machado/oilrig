// Check the source graph too. A workspace dependency check alone misses relative
// imports, re-exports and lazy imports reaching into a sibling's implementation.
import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { parseSync } from 'vite';

const fail = (file: string, message: string) => {
  console.error(file + ' — ' + message);
  process.exitCode = 1;
};
const files = globSync(['apps/*/package.json', 'examples/*/package.json', 'packages/*/package.json',
  'packages/shared/geometry/package.json', 'packages/models/*/*/package.json']);
const workspaces = files.map(file => {
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const dir = dirname(file);
  if (!manifest.private || !manifest.name.startsWith('@oilrig/')) fail(file, 'Expected a private @oilrig workspace');
  const dependencies = { ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.devDependencies };
  for (const [key, version] of Object.entries(dependencies)) {
    if (key.startsWith('@oilrig/') && version !== 'workspace:*') fail(file, 'Use workspace:* for ' + key);
  }
  const deps = new Set(Object.keys(dependencies));
  return { name: manifest.name as string, file, dir, deps };
});
const local = new Map(workspaces.map(w => [w.name, w]));
for (const { dir, file, deps, name } of workspaces) {
  const model = dir.startsWith('packages/models/');
  const audio = dir === 'packages/audio';
  const library = model || audio || ['packages/model-api', 'packages/model-studio', 'packages/shared/geometry'].includes(dir);
  const studio = dir === 'apps/design-studio' || dir.startsWith('examples/');
  const allowedLibraries = new Set<string>();
  if (model || audio || dir === 'packages/model-studio') allowedLibraries.add('packages/model-api');
  if (model) allowedLibraries.add('packages/shared/geometry');
  function check(source: string, spec: string) {
    const key = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    const target = local.get(key);
    if (key.startsWith('@oilrig/') && !target) fail(source, 'Unknown workspace ' + key);
    if (spec.startsWith('/') || spec.startsWith('file:')) fail(source, 'Avoid absolute imports ' + spec);
    if (spec.startsWith('.')) {
      const path = resolve(dirname(source), spec.split('?')[0]);
      if (!relative('docs/screenshots', path).startsWith('..') && dir === 'apps/client' && path.endsWith('.webp')) return;
      const owner = workspaces.filter(w => !relative(w.dir, path).startsWith('..'))
        .sort((a, b) => b.dir.length - a.dir.length)[0];
      if (owner?.dir !== dir) fail(source, 'Import a public entry point instead of ' + spec);
      return;
    }
    if (target && !deps.has(key)) fail(source, 'Undeclared workspace import ' + spec);
    if (target?.dir.startsWith('apps/')) fail(source, 'Applications cannot be imported by other workspaces');
    if (!studio && target?.dir === 'packages/model-studio') fail(source, 'Editor code belongs to the Studio');
    if (studio && target?.dir === 'packages/shared') fail(source, 'Studio cannot depend on game simulation');
    if (library && target && !allowedLibraries.has(target.dir)) fail(source, name + ' cannot import ' + spec);
    if (audio && key === 'three') fail(source, 'Audio must remain renderer-free');
    if (library && !target && key !== 'three' && !(source === file && key === '@types/three')) {
      fail(source, 'Unexpected model dependency ' + spec);
    }
    if (library && key === 'three' && !deps.has('three') && dir !== 'packages/model-api') fail(source, 'Missing Three.js dependency');
    if (dir === 'packages/shared' && (key === 'three' || target?.dir === 'packages/shared/geometry')) {
      fail(source, 'Simulation must remain renderer-free');
    }
    if (dir === 'packages/shared' && target && source !== file && target.dir !== 'packages/model-api' &&
        (!target.dir.startsWith('packages/models/') || spec !== key + '/definition')) fail(source, 'Use only data definitions in the simulation');
  }
  for (const dep of deps) check(file, dep);
  for (const path of globSync(dir + '/**/*.{ts,js}', { exclude: ['**/node_modules/**', '**/dist/**'] })) {
    if (dir === 'packages/shared' && path.startsWith('packages/shared/geometry/')) continue;
    const code = readFileSync(path, 'utf8');
    const { module } = parseSync(path, code);
    for (const i of module.staticImports) check(path, i.moduleRequest.value);
    for (const e of module.staticExports) for (const i of e.entries) if (i.moduleRequest) check(path, i.moduleRequest.value);
    for (const i of module.dynamicImports) {
      const raw = code.slice(i.moduleRequest.start, i.moduleRequest.end);
      if (/^['"][^'"]+['"]$/.test(raw)) check(path, raw.slice(1, -1));
      else if (library || studio) fail(path, 'Use literal imports for portable code');
    }
  }
}
if (!process.exitCode) console.log('Workspace boundaries passed for ' + workspaces.length + ' packages');
