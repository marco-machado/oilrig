import { studioURL } from './studio.ts';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

async function start(page: Page, model = 'rescue-vtol') {
  await page.goto(studioURL + '/?inspect&model=' + model);
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
}

async function save(page: Page, info: TestInfo, type: string) {
  await page.locator('#export-open').click();
  const download = page.waitForEvent('download', { timeout: 20000 });
  await page.locator('[data-export="' + type + '"]').click();
  const result = await download;
  const path = info.outputPath(result.suggestedFilename());
  await result.saveAs(path);
  return path;
}

test('generated controls change the aircraft, share settings and restore defaults on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  const length = page.getByLabel('Fuselage length');
  const parameters = page.locator('#parameters-open');
  await parameters.click();
  await length.fill('9');
  await page.locator('[data-parameter=tilt]').fill('30');
  await page.getByLabel('Rotor speed').fill('360');
  await expect(page.locator('[data-tilt=forward]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#rotors')).toHaveAttribute('aria-label', 'Stop rotors');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await page.evaluate(() => (window as any).__designStudio.rescueVTOL.validate().dimensions.z)).toBeCloseTo(9);
  await page.reload();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true');
  await parameters.click();
  await expect(length).toHaveValue('9');
  await expect(page.locator('[data-parameter=tilt]')).toHaveValue('30');
  await page.getByText('Restore defaults').click();
  await expect(length).toHaveValue('12');
  await expect(page.locator('[data-parameter=tilt]')).toHaveValue('0');
  await expect(page.getByLabel('Rotor speed')).toHaveValue('0');
  await expect(page).not.toHaveURL(/p\.length|tilt=forward/);
});

test('GLB captures just the model, round-trips locally, and recovers from bad imports', async ({ page }, info) => {
  await start(page);
  await page.locator('#parameters-open').click();
  await page.locator('[data-parameter=length]').fill('9');
  const path = await save(page, info, 'glb');
  const bytes = await readFile(path);
  expect(bytes.toString('ascii', 0, 4)).toEqual('glTF');
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const root = gltf.nodes.find((node: { name: string }) => node.name === 'VTOL_Root');
  expect([root.matrix[0], root.matrix[5], root.matrix[10]]).toEqual([0.75, 0.75, 0.75]);
  expect(gltf.extensionsUsed).toContain('EXT_mesh_gpu_instancing');
  expect(gltf.extensionsUsed).not.toContain('KHR_lights_punctual');
  expect(gltf.materials).toHaveLength(5);
  const input = page.locator('#glb-file');
  await input.setInputFiles(path);
  await expect(page.locator('[data-model=imported]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#rotors')).toBeHidden();
  await expect(page.locator('#reference-open')).toBeHidden();
  expect((await readFile(await save(page, info, 'glb'))).equals(bytes)).toBe(true);
  await input.setInputFiles({ name: 'broken.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('bad') });
  await expect(page.locator('#file-status')).toContainText('valid binary glTF');
  await expect(page.locator('[data-model=imported]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#remove-glb').click();
  await expect(page.locator('[data-model=imported]')).toHaveCount(0);
  await expect(page.locator('[data-model=manta]')).toHaveAttribute('aria-pressed', 'true');
});

test('downloads a configured ES module and an interactive, offline single-model viewer', async ({ page, browser }, info) => {
  await start(page);
  await page.locator('#parameters-open').click();
  await page.locator('[data-parameter=tilt]').fill('42');
  const js = await readFile(await save(page, info, 'js'), 'utf8');
  expect(js).toContain('createModel');
  expect(js).toContain('createRescueVTOL');
  expect(js).toContain('"tilt":42');
  expect(js).not.toMatch(/__STUDIO_|from ['"]@oilrig/);
  const viewer = await save(page, info, 'html');
  const standalone = await browser.newPage({ offline: true });
  const errors: string[] = [];
  standalone.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
  standalone.on('pageerror', error => errors.push(error.message));
  await standalone.goto(pathToFileURL(viewer).href);
  await expect(standalone.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 30000 });
  await expect(standalone.locator('h1')).toHaveText('Heavy Rescue VTOL');
  await standalone.locator('summary').click();
  const tilt = standalone.getByLabel('Nacelle tilt');
  await expect(tilt).toHaveValue('42');
  await tilt.fill('15');
  await expect(tilt).toHaveValue('15');
  expect(errors).toEqual([]);
  await standalone.close();
});

test('the OR-04 GLB contains embedded fabric normals and a frozen instrument display', async ({ page }, info) => {
  await start(page, 'or-04');
  const bytes = await readFile(await save(page, info, 'glb'));
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  expect(gltf.materials.some((m: any) => m.normalTexture)).toBe(true);
  expect(gltf.materials.find((m: any) => m.name === 'Curved instrument glass').emissiveTexture).toBeDefined();
  expect(gltf.images.every((image: any) => image.bufferView !== undefined && !image.uri)).toBe(true);
});

test('every built-in model exports a working module with its own controls', async ({ page }, info) => {
  await start(page, 'manta');
  const catalog = page.locator('#models [data-model]');
  await expect(catalog).toHaveCount(10);
  for (const button of await catalog.all()) {
    await button.click();
    const id = await button.getAttribute('data-model');
    const module = await save(page, info, 'js');
    const source = await readFile(module, 'utf8');
    expect(source, id!).not.toMatch(/__STUDIO_|from ['"]@oilrig/);
    await page.locator('#glb-file').setInputFiles(module);
    const frame = page.frameLocator('.live-preview iframe');
    await expect(frame.locator('body'), id!).toHaveAttribute('data-ready', 'true', { timeout: 15000 });
    await expect(frame.locator('#fields input').first(), id!).toBeVisible();
    await page.locator('.live-preview').getByText('Close').click();
    await expect(page.locator('.live-preview')).toHaveCount(0);
  }
});

test('restores a complete preset, rejects incompatible files and leaves markers out of GLB', async ({ page }, info) => {
  await page.goto(studioURL + '/?model=rescue-vtol');
  await page.locator('#parameters-open').click();
  await page.getByText('Physical layout', { exact: true }).click();
  await page.getByLabel('Position X').fill('-0.63');
  await page.getByLabel('Fuselage length').fill('9');
  await page.locator('#export-open').click();
  const saving = page.waitForEvent('download');
  await page.locator('[data-export=json]').click();
  const path = info.outputPath('aircraft.json');
  await (await saving).saveAs(path);
  const data = JSON.parse(await readFile(path, 'utf8'));
  expect(data.parts[0].position[0]).toBe(-0.63);
  await page.locator('[data-model=manta]').click();
  await page.locator('#glb-file').setInputFiles(path);
  await expect(page.locator('[data-model=rescue-vtol]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#parameters-open').click();
  await page.getByText('Physical layout', { exact: true }).click();
  await expect(page.getByLabel('Position X')).toHaveValue('-0.63');
  await expect(page.getByLabel('Fuselage length')).toHaveValue('9');
  await page.locator('#export-open').click();
  const snapshot = page.waitForEvent('download');
  await page.locator('[data-export=glb]').click();
  const glb = info.outputPath('aircraft.glb');
  await (await snapshot).saveAs(glb);
  const bytes = await readFile(glb);
  expect(JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))).materials).toHaveLength(5);
  data.version = 'future';
  await page.locator('#glb-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#file-status')).toContainText('Incompatible');
  await page.locator('#parameters-open').click();
  await expect(page.getByLabel('Fuselage length')).toHaveValue('9');
});

test('runs a downloaded module in an opaque frame and reopens the configured copy', async ({ page }, info) => {
  await page.goto(studioURL + '/?model=rescue-vtol');
  await page.locator('#export-open').click();
  const download = page.waitForEvent('download');
  await page.locator('[data-export=js]').click();
  const path = info.outputPath('rescue.js');
  await (await download).saveAs(path);
  const file = page.locator('#glb-file');
  await file.setInputFiles(path);
  const frame = page.frameLocator('.live-preview iframe');
  await expect(page.locator('.live-preview iframe')).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame.locator('body')).toHaveAttribute('data-ready', 'true', { timeout: 20000 });
  expect(await frame.locator('body').evaluate(() => {
    try { return parent.document.title; } catch { return 'isolated'; }
  })).toBe('isolated');
  await frame.getByLabel('Nacelle tilt').fill('51');
  const saving = page.waitForEvent('download');
  await page.getByText('Save JavaScript').click();
  const configured = info.outputPath('configured.js');
  await (await saving).saveAs(configured);
  await page.locator('.live-preview').getByText('Close').click();
  await file.setInputFiles(configured);
  await expect(frame.getByLabel('Nacelle tilt')).toHaveValue('51');
  await page.keyboard.press('Escape');
  await expect(page.locator('.live-preview')).toHaveCount(0);
});
