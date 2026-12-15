/**
 * Builds the interface page (apps/client/src/ui-page) into one file that opens straight from disk,
 * with its script, styles, fonts and pictures inlined, then opens it in headless Chrome and fails
 * on any console error or a screen that did not draw.
 *
 *   pnpm ui-page               writes oilrig-ui.html at the repository root
 *   pnpm ui-page <file>        writes it there instead
 *   pnpm ui-page --no-check    skips the browser check
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { catalog } from '../apps/design-studio/src/catalog.ts';

const repo = resolve(import.meta.dirname, '..');
const client = join(repo, 'apps/client');
const args = process.argv.slice(2);
const check = !args.includes('--no-check');
const target = resolve(args.find((a) => !a.startsWith('--')) ?? join(repo, 'oilrig-ui.html'));

const result = await build({
  configFile: false,
  // Only the gallery build collects UI samples from both applications.
  plugins: [{
    name: 'oilrig:studio-gallery',
    resolveId(id) { if (id === 'virtual:studio-gallery') return '\0' + id; },
    load(id) {
      if (id !== '\0virtual:studio-gallery') return;
      const models = catalog.map(({ id, label, title, code, views }) => ({ id, label, title, code, views }));
      const asset = (file: string) => JSON.stringify(join(repo, 'apps/design-studio', file));
      return [
        'export { default as studioHtml } from ' + asset('index.html?raw') + ';',
        'export { default as studioCss } from ' + asset('src/viewer.css?inline') + ';',
        'export const studioCatalog = ' + JSON.stringify(models) + ';',
      ].join('\n');
    },
  }],
  root: client,
  base: './',
  publicDir: false,
  logLevel: 'warn',
  build: {
    write: false,
    target: 'es2024',
    assetsInlineLimit: () => true,
    modulePreload: false,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 4000,
    rolldownOptions: {
      input: join(client, 'src/ui-page/index.html'),
      output: { codeSplitting: false },
    },
  },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((r) => ('output' in r ? r.output : []));
const page = files.find((f) => f.type === 'asset' && f.fileName.endsWith('.html'));
if (page?.type !== 'asset') throw new Error('The build made no page');
// Put the script and the stylesheet into the page itself; anything else left over is an error.
let html = String(page.source);
for (const file of files) {
  if (file === page) continue;
  const name = file.fileName.split('/').pop()!;
  if (file.type === 'chunk' && file.isEntry) {
    const tag = new RegExp(`<script\\b[^>]*\\bsrc="[^"]*${name}"[^>]*></script>`);
    if (!tag.test(html)) throw new Error(`The page does not load ${name}`);
    html = html.replace(tag, () => `<script type="module">${file.code.replace(/<\/script/gi, '<\\/script')}</script>`);
  } else if (file.type === 'asset' && name.endsWith('.css')) {
    const tag = new RegExp(`<link\\b[^>]*href="[^"]*${name}"[^>]*>`);
    if (!tag.test(html)) throw new Error(`The page does not load ${name}`);
    html = html.replace(tag, () => `<style>${String(file.source)}</style>`);
  } else {
    throw new Error(`Not inlined: ${file.fileName}`);
  }
}
await writeFile(target, html);
const size = (await readFile(target)).length;
console.log(`ui-page: wrote ${target} (${(size / 1e6).toFixed(2)} MB)`);

if (check) {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const tab = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    tab.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(pathToFileURL(target).href);
    // The account boards act after 1.2 s; the sign-up page waits on its own /auth/me.
    await tab.waitForTimeout(2500);
    const boards = await tab.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.g-board')].map((b) => ({
        title: b.querySelector('figcaption b')?.textContent ?? '?',
        drawn: (b.querySelector('.g-board__stage')?.shadowRoot?.querySelector('.g-body')?.childElementCount ?? 0) > 0,
      })),
    );
    const blank = boards.filter((b) => !b.drawn).map((b) => b.title);
    if (blank.length) errors.push(`Screens that drew nothing: ${blank.join(', ')}`);
    if (errors.length) {
      console.error(`ui-page: the page has problems:\n  ${errors.join('\n  ')}`);
      process.exitCode = 1;
    } else {
      console.log(`ui-page: ${boards.length} screens drew, no console errors`);
    }
  } finally {
    await browser.close();
  }
}
