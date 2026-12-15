// Exercise the actual export bundles in an empty consumer. Only Three.js is
// installed there. No workspace resolution, game files or registry access.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import type { Definition } from '@oilrig/model-api';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundle, modelIds } from '../apps/design-studio/studio-exports.ts';

// Resolve actual entry points like the server does, following transitive imports.
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === 'three' || id.startsWith('three/')) throw new Error('Rendering dependency in model definition: ' + id);
    return next(id, context);
  },
});
const definitions = new Map<string, Definition>();
try {
  for (const id of modelIds) {
    const { definition } = await import('@oilrig/' + id + '/definition');
    assert.equal(definition.id, id);
    definitions.set(id, definition);
  }
  await import('@oilrig/shared/layout/aircraft.ts');
} finally {
  hooks.deregister();
}

const { preset } = await import('@oilrig/model-api');
const { catalog } = await import('../apps/design-studio/src/catalog.ts');
assert.deepEqual(catalog.map(entry => entry.id).sort(), [...modelIds].sort(), 'Every catalog entry needs a standalone factory');
const scratch = mkdtempSync(join(tmpdir(), 'oilrig-models-'));
try {
  const three = realpathSync('apps/design-studio/node_modules/three');
  writeFileSync(join(scratch, 'package.json'), JSON.stringify({
    private: true, type: 'module', dependencies: { three: 'file:' + three },
  }));
  execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--no-fund', '--no-audit',
    '--cache', join(scratch, '.cache')], { cwd: scratch });
  for (const id of modelIds) {
    const file = join(scratch, id + '.js');
    const code = await bundle(id, () => {});
    const definition = definitions.get(id)!;
    const saved = preset(definition);
    const data: Record<string, unknown> = { PRESET: saved, SETTINGS: saved.parameters, PARAMETERS: definition.parameters };
    assert.doesNotMatch(code, /from ['"]@oilrig\//);
    writeFileSync(file, code.replace(/__STUDIO_(SETTINGS|PARAMETERS|PRESET)__/g, (_, key) => JSON.stringify(data[key])));
    const mod = await import(pathToFileURL(file).href);
    assert.equal(typeof mod.createModel, 'function', id);
    assert.deepEqual(mod.preset, saved);
    // The other two factories draw cockpit instruments on a real browser canvas.
    if (id !== 'manta' && id !== 'or-04') {
      const model = mod.createModel();
      assert(model.group.isObject3D);
      model.group.position.set(2, 3, 4);
      model.update(1 / 60, { movement: 1, rotorRpm: 200 });
      assert.deepEqual(model.group.position.toArray(), [2, 3, 4]);
    }
  }
  console.log('Isolated Three.js imports passed for ' + modelIds.join(', '));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
