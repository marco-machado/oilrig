import type { Page } from '@playwright/test';
import { build } from 'vite';
import { fileURLToPath } from 'node:url';

const scripts = new Map<string, Promise<string>>();

async function bundle(entry: string) {
  const output = await build({
    configFile: false,
    logLevel: 'warn',
    build: { write: false, target: 'es2024', lib: { entry: fileURLToPath(new URL(`${entry}.ts`, import.meta.url)), formats: ['es'], fileName: entry } },
  });
  const [result] = [output].flat();
  if (!('output' in result)) throw new Error('No bundle');
  return result.output[0].code;
}

/** Opens a page of its own for `entry`, a module of this folder that draws one thing and sets `global` when it is ready. */
export async function openPixels(page: Page, entry: string, global: string) {
  if (!scripts.has(entry)) scripts.set(entry, bundle(entry));
  const script = await scripts.get(entry)!;
  // On the site's own address, because a page needs a secure one to have WebGPU.
  await page.route(`**/${entry}/*`, route => route.request().url().endsWith('.js')
    ? route.fulfill({ contentType: 'text/javascript', body: script })
    : route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="page.js"></script>' }));
  page.on('pageerror', error => { throw error; });
  await page.goto(`/${entry}/`);
  await page.waitForFunction(name => name in window, global, { timeout: 60_000 });
}
