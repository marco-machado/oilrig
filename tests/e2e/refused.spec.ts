import { type Page, expect, test } from '@playwright/test';

// A browser that gives the page no WebGPU is shown why and told to the server, whose log is
// the only record of such visitors. Each way of having no WebGPU is made in the page before
// it loads; nothing here comes aboard, so nothing takes the mouse.

/** Loads the game with `withoutWebGPU` run first, and returns what the page told the server and how it answered. */
async function refused(page: Page, withoutWebGPU: () => void) {
  await page.addInitScript(withoutWebGPU);
  const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/refused' && r.method() === 'POST');
  await page.goto('/?offline');
  const request = await sent;
  const response = await request.response();
  await expect(page.locator('.fatal')).toBeVisible();
  return { report: request.postDataJSON(), status: response?.status(), message: await page.locator('.fatal').innerText() };
}

test('a browser with no navigator.gpu is reported as no-api', async ({ page }) => {
  const r = await refused(page, () => {
    delete (Navigator.prototype as { gpu?: unknown }).gpu;
  });
  expect(r.message).toContain('Oilrig needs WebGPU');
  expect(r.report).toMatchObject({ cause: 'no-api', webgl2: true });
  expect(r.report.gpu.length).toBeGreaterThan(0);
  expect(r.status).toBe(204);
});

test('reloading the page does not report the visitor again', async ({ page }) => {
  let reports = 0;
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/refused') reports += 1;
  });
  await refused(page, () => {
    delete (Navigator.prototype as { gpu?: unknown }).gpu;
  });
  await page.reload();
  await expect(page.locator('.fatal')).toBeVisible();
  await page.waitForTimeout(500);
  expect(reports).toBe(1);
});

test('a browser that gives no adapter is reported as no-adapter', async ({ page }) => {
  const r = await refused(page, () => {
    navigator.gpu.requestAdapter = async () => null;
  });
  expect(r.message).toContain('WebGPU could not be initialised');
  expect(r.report).toMatchObject({ cause: 'no-adapter', webgl2: true });
  expect(r.status).toBe(204);
});

test('a browser whose adapter gives no device is reported as no-device', async ({ page }) => {
  const r = await refused(page, () => {
    GPUAdapter.prototype.requestDevice = () => Promise.reject(new Error('no device'));
  });
  expect(r.message).toContain('WebGPU could not be initialised');
  expect(r.report).toMatchObject({ cause: 'no-device', webgl2: true });
  expect(r.status).toBe(204);
});

test('a browser with neither WebGPU nor WebGL2 is reported with webgl2 false', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.gpu.requestAdapter = async () => null;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === 'webgl2' ? null : (getContext as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof getContext;
  });
  const sent = page.waitForRequest((r) => new URL(r.url()).pathname === '/refused' && r.method() === 'POST');
  await page.goto('/?offline');
  expect((await sent).postDataJSON()).toEqual({ cause: 'no-adapter', webgl2: false, gpu: null });
  const message = page.getByRole('alert');
  await expect(message).toContainText('Your browser couldn’t start WebGPU');
  await expect(message).toContainText('graphics acceleration');
});
