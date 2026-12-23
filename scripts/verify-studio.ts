// A clean, offline build in a workspace without the game, simulation or server.
// Reuse only the lockfile and the pnpm store populated by the main install.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(), 'oilrig-studio-'));
const run = (...args: string[]) => execFileSync('pnpm', args, { cwd: scratch, stdio: 'inherit' });
try {
  const store = dirname(execFileSync('pnpm', ['store', 'path'], { encoding: 'utf8' }).trim());
  for (const path of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'tsconfig.base.json', 'apps/design-studio',
    'packages/audio/package.json', 'packages/model-api', 'packages/model-studio', 'packages/models', 'packages/shared/geometry', 'examples/modelkit']) {
    cpSync(path, join(scratch, path), {
      recursive: true, filter: path => !['node_modules', 'dist'].includes(basename(path)),
    });
  }
  run('install', '--offline', '--store-dir', store, '--package-import-method=copy', '--frozen-lockfile', '--filter', '@oilrig/design-studio...', '--filter', '@oilrig/studio-example...');
  run('--filter', '@oilrig/design-studio', 'build');
  run('--filter', '@oilrig/studio-example', 'build');
  const dir = join(scratch, 'apps/design-studio/dist');
  assert.deepEqual(readdirSync(dir), ['design-studio.html']);
  const html = readFileSync(join(dir, 'design-studio.html'), 'utf8');
  assert.match(html, /<script type="module">/);
  assert.doesNotMatch(html, /<script[^>]*\bsrc=|<link[^>]*rel="stylesheet"/i);
  console.log('Studio and embedded example built without Oilrig sources.');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
