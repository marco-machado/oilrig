import { studioExports } from './studio-exports.ts';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Inline the Design Studio entry after Vite has resolved every shader, font and image.
 * A file URL can then load the same renderer without a module server or a CDN. */
function portableViewer(): Plugin {
  return {
    name: 'oilrig:portable-design-studio',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html'];
        if (page?.type !== 'asset') throw new Error('Missing Design Studio page');
        let html = String(page.source);
        for (const [name, file] of Object.entries(bundle)) {
          if (file === page) continue;
          if (file.type === 'chunk' && file.isEntry) {
            const tag = /<script\b[^>]*\bsrc="[^"]*"[^>]*><\/script>/i;
            if (!tag.test(html)) throw new Error('Missing Design Studio script tag');
            html = html.replace(tag, () => '<script type="module">' + file.code.replace(/<\/script/gi, '<\\/script') + '</script>');
          } else if (file.type === 'asset' && name.endsWith('.css')) {
            const tag = /<link\b[^>]*rel="stylesheet"[^>]*>/i;
            if (!tag.test(html)) throw new Error('Missing Design Studio stylesheet tag');
            html = html.replace(tag, () => '<style>' + String(file.source) + '</style>');
          } else {
            throw new Error('Unexpected external Design Studio dependency: ' + name);
          }
          delete bundle[name];
        }
        page.fileName = 'design-studio.html';
        page.source = html;
      },
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [studioExports(), portableViewer(), {
    name: 'oilrig:studio-entry',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [path, query] = (req.url ?? '').split('?');
        if (path !== '/design-studio.html' && path !== '/drone.html') return next();
        res.writeHead(302, { Location: '/' + (query ? '?' + query : '') });
        res.end();
      });
    },
  }],
  server: { host: '127.0.0.1', port: 5186 },
  build: {
    outDir: 'dist',
    target: 'es2024',
    assetsInlineLimit: () => true,
    modulePreload: false,
    cssCodeSplit: false,
    rolldownOptions: {
      input: resolve(import.meta.dirname, 'index.html'),
      output: { codeSplitting: false },
    },
  },
});
