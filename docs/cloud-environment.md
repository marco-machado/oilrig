# Cloud environment

How the "Oilrig" cloud environment for Claude Code sessions (claude.ai/code) is set up, what works in it and what does not. The environment itself is stored on claude.ai, not in this repository: its setup script and variables are edited under the project's settings, Cloud environment, the gear beside "Oilrig". This file is the reference copy, so the environment can be rebuilt from it. When the script changes there, update it here too.

## What a session gets

| Step | State in a cloud session |
| --- | --- |
| Node | 24 (`node -v`), as `package.json` requires. The image defaults to Node 22 |
| `pnpm install --frozen-lockfile` | done by the setup script before the session starts |
| `pnpm typecheck` | passes |
| `pnpm test` (unit and server) | passes: 19 files, 146 tests, under a minute |
| `pnpm build` | passes |
| `pnpm dev`, `pnpm preview` | start; the world itself needs WebGPU to draw (see below) |
| `pnpm test:render`, `pnpm perf`, `pnpm trace`, `pnpm screenshots` | the default Chrome configuration targets a hardware GPU. For a Linux smoke test, use the SwiftShader setup below |
| `pnpm test:auth` | partly: the account flow passes, the check that waits for the world to load times out |
| Deploying | not from here: the server runs in a container on a VPS ([deployment guide](deployment.md)), and the environment holds no credentials for it, on purpose |

## Software WebGPU with SwiftShader

When Linux has no usable hardware adapter, SwiftShader can run the game's WebGPU rendering and compute shaders on the CPU. The following setup was verified with Playwright 1.65.1 and its bundled Chrome Headless Shell 159.0.8154.6. These flags apply only to the test browser Playwright launches. Use a hardware GPU for frame-rate measurements.

From the repository root with Node 24 and the project dependencies installed, install the matching headless shell and start the game. If `pnpm dev` is already serving the game on port 5173, reuse it.

```bash
pnpm exec playwright install --only-shell chromium
pnpm dev
```

In a second terminal at the repository root, select Mesa's lavapipe Vulkan driver for Chrome's graphics layer. On Debian or Ubuntu, `sudo apt install mesa-vulkan-drivers` provides it. Find its manifest with `ls /usr/share/vulkan/icd.d/lvp*.json` and substitute that path below. In the tested container, omitting this step caused Chrome to report a missing `VK_KHR_surface` extension and the game to lose its device.

```bash
export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.json
export VK_ICD_FILENAMES="$VK_DRIVER_FILES"
```

In that same terminal, run this offline check. It loads the world on Low, waits for the tender to receive wave heights computed on the GPU device, and prints the adapter used by the game's own renderer. The `--use-webgpu-adapter=swiftshader` flag selects SwiftShader for the game.

```bash
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({
  args: [
    '--enable-unsafe-webgpu', '--enable-gpu', '--enable-unsafe-swiftshader',
    '--use-angle=vulkan', '--use-vulkan=swiftshader', '--enable-features=Vulkan',
    '--disable-vulkan-surface', '--use-webgpu-adapter=swiftshader',
  ],
});
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
  page.on('pageerror', error => console.error(error));
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()); });
  await page.goto('http://localhost:5173/?offline&q=low&hour=12&weather=fair', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__oilrig?.tender.state.readbacks > 0, undefined,
    { polling: 250, timeout: 240_000 });
  const result = await page.evaluate(() => {
    const { renderer, stats, tender } = window.__oilrig;
    const { device, isWebGPUBackend } = renderer.backend;
    return {
      webgpu: isWebGPUBackend,
      adapter: device.adapterInfo.architecture,
      core: device.features.has('core-features-and-limits'),
      frames: stats.frames,
      readbacks: tender.state.readbacks,
    };
  });
  console.log(result);
  assert.ok(result.webgpu && result.adapter === 'swiftshader' && result.core);
} finally {
  await browser.close();
}
JS
```

A successful run reports `webgpu: true`, `adapter: 'swiftshader'`, `core: true` and positive frame and readback counts. Reuse the same launch options for other functional checks. The repository's standard Playwright configuration selects installed Chrome and Metal. Setting `PW_BASE_URL` changes the server address only.

Earlier runs in the cloud image lost the SwiftShader device during startup with the standard suite flags. With Mesa lavapipe (`VK_ICD_FILENAMES=/opt/lavapipe/lvp_icd.json`, `--use-vulkan=native` and `--use-angle=vulkan`), Low took about 200 ms per frame, High and Ultra missed the frame budget, screenshots were black, and the tender received no wave readbacks.

### Temporal anti-aliasing in compatibility mode

Three.js applies each material's blend settings to all scene-pass outputs on a WebGPU compatibility device. Transparent materials can therefore read source alpha from the motion output as well as the visible color. Oilrig uses RGBA16F for motion on these devices so the shader supplies that alpha. On core devices, motion uses RG16F. Temporal anti-aliasing (TRAA) reads the same X/Y motion components in both cases. [Scene pass and motion texture](../apps/client/src/render/pipeline.ts).

The compatibility regression in `pnpm test:render` requests a device without core features, renders Low with TRAA enabled, and checks that resolved frames reach the history texture without pipeline errors. Three.js can still log its informational warning about shared blend settings.

In the Linux software-rendered smoke test, Chromium 156 completed 77 temporal resolves on its OpenGLES WebGPU adapter at 640×400 with `--disable-gpu-watchdog`. That backend also intermittently lost the device with an incomplete OpenGL framebuffer, including at the same viewport size. Chrome Headless Shell 159 completed the Low-preset gameplay checks and rendered both camera views on a SwiftShader device requested without core features.

## No AI attribution

`AGENTS.md` forbids attribution lines in commits, PRs, issues, comments and code. Four things enforce it in cloud sessions:

1. `.claude/settings.json` in this repository sets `attribution.commit` and `attribution.pr` to empty strings and `sessionUrl` to `false`, which removes the trailers and footer Claude Code would add. This also covers local sessions.
2. The setup script writes the same settings to `~/.claude/settings.json`, so they hold even on a branch that predates the repository file.
3. The setup script installs a global `commit-msg` hook that deletes `Co-Authored-By:` lines naming Claude or Anthropic, `Claude-Session:` lines and "Generated with … Claude" lines from every commit message. Other co-author lines are left alone.
4. The environment's variables `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL` make commits carry the owner's identity instead of the image's default "Claude" author.

The hook cannot see PR titles, PR bodies, issues or review comments: there the settings and the rule in `AGENTS.md` are what apply. They are not airtight: the GitHub tool appended a "Generated by" footer to the body of the PR that added this file, and it had to be edited out. Read a PR, issue or comment back after writing it.

## Node 24

The image puts `/opt/node22/bin` on `PATH` and also ships Node 24 in `/opt/node24`. `~/.local/bin` comes earlier on `PATH`, so the setup script links `node`, `npm`, `npx` and `corepack` there. pnpm comes from the image and switches itself to the version in `packageManager`. If a future image drops `/opt/node24`, the script skips the links and `node -v` shows 22: install 24 with `nvm install 24` (nvm is in `/opt/nvm`) and update the script.

## Setup script

Runs as root each time a session's container is built fresh, from the directory that holds the checkout. It must not fail, or the session does not start, so the dependency step only prints a message when it goes wrong.

```bash
#!/bin/bash
# Cloud environment setup for marco-machado/oilrig. Documented in docs/cloud-environment.md.

# 1. No AI attribution (AGENTS.md, Conventions): empty attribution lines for commits and PRs.
mkdir -p ~/.claude
cat > ~/.claude/settings.json <<'EOF'
{
  "attribution": { "commit": "", "pr": "", "sessionUrl": false }
}
EOF

# 2. Backstop: strip attribution lines from every commit message.
mkdir -p ~/.githooks
cat > ~/.githooks/commit-msg <<'EOF'
#!/bin/sh
sed -i -E '/^Co-Authored-By:.*(Claude|Anthropic)/Id; /^Claude-Session:/Id' "$1"
sed -i -E '/Generated with .*Claude/Id' "$1"
EOF
chmod +x ~/.githooks/commit-msg
git config --global core.hooksPath ~/.githooks

# 3. Node 24 (package.json engines). The image defaults to Node 22 and ships 24 in /opt/node24.
#    ~/.local/bin comes before the image's Node on PATH, so these links win.
if [ -x /opt/node24/bin/node ]; then
  mkdir -p ~/.local/bin
  for b in node npm npx corepack; do ln -sf /opt/node24/bin/$b ~/.local/bin/$b; done
fi
export PATH="$HOME/.local/bin:/opt/node22/bin:$PATH"

# 4. Dependencies. Never fail the session start.
if [ -d oilrig ]; then
  (cd oilrig && pnpm install --frozen-lockfile) || echo "oilrig: dependency setup failed"
fi
exit 0
```

## Environment settings

- Network access: unrestricted (the npm registry must be reachable).
- Variables: the four `GIT_*` identity variables above, and `GITHUB_TOKEN`.
- Repositories: `marco-machado/oilrig`.
