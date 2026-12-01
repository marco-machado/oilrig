import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';
import { type Plugin, defineConfig } from 'vite';

// `pnpm dev` (scripts/dev.ts) runs the Node server next to Vite; the paths the server answers
// are passed on to it. The Host header is left as the browser sent it (changeOrigin: false),
// because the server refuses requests whose Origin is not the address they came to.

const server = `http://localhost:${process.env.SERVER_PORT ?? 8787}`;
const toServer = { target: server, changeOrigin: false };

const brotli = promisify(brotliCompress);

/** Writes a Brotli copy (`.br`) beside each text file of the build. The Node server sends it to
 * a browser that accepts it (`precompressed` in server.ts), which every browser that can run the
 * game does: 1.5 MB of scripts on the wire instead of 5.7 MB, or the 2.0 MB a proxy's own
 * compression makes of them. */
function precompress(): Plugin {
  let dir = '';
  return {
    name: 'oilrig:precompress',
    apply: 'build',
    writeBundle(options) {
      if (options.dir) dir = resolve(options.dir);
    },
    async closeBundle() {
      if (!dir) return;
      const names = (await readdir(dir, { recursive: true })).filter((n) => /\.(js|css|html|json|svg)$/.test(n));
      await Promise.all(
        names.map(async (n) => {
          const data = await readFile(join(dir, n));
          // Under a kilobyte there is nothing to gain.
          if (data.length < 1024) return;
          await writeFile(join(dir, `${n}.br`), await brotli(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }));
        }),
      );
    },
  };
}

export default defineConfig({
  plugins: [precompress()],
  server: {
    port: Number(process.env.CLIENT_PORT ?? 5173),
    proxy: {
      '^/ws$': { ...toServer, ws: true },
      '^/(auth|api)/': toServer,
      '^/(mcp|healthz)$': toServer,
    },
  },
  environments: {
    client: {
      build: {
        // The Node server serves this directory (STATIC_DIR).
        outDir: 'dist/client',
        emptyOutDir: true,
        target: 'es2024',
        chunkSizeWarningLimit: 6000,
        // The game, the standalone object viewer (/viewer.html) and the sign-up page.
        rolldownOptions: {
          input: {
            main: resolve(import.meta.dirname, 'index.html'),
            viewer: resolve(import.meta.dirname, 'viewer.html'),
            signup: resolve(import.meta.dirname, 'signup.html'),
          },
          // Rapier inlines its WASM as ~4 MB of base64: a chunk of its own keeps that cached
          // across deploys instead of riding along with every change to the game's code.
          output: {
            codeSplitting: {
              groups: [{ name: 'rapier', test: /[\\/]@dimforge[\\/]rapier3d-compat[\\/]/ }],
            },
          },
        },
      },
    },
  },
});
