import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DIMS } from '@oilrig/shared';

test('restores a complete preset, rejects incompatible files and leaves markers out of GLB', async ({ page }, info) => {
  await page.goto('/design-studio.html?model=rescue-vtol&environment=studio');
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
  const bytes = await readFile(await (await snapshot).path());
  expect(JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12))).materials).toHaveLength(5);
  data.version = 'future';
  await page.locator('#glb-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator('#file-status')).toContainText('Incompatible');
  await page.locator('#parameters-open').click();
  await expect(page.getByLabel('Fuselage length')).toHaveValue('9');
});

test('runs a downloaded module in an opaque frame and reopens the configured copy', async ({ page }, info) => {
  await page.goto('/design-studio.html?model=rescue-vtol&environment=studio');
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

test('flies and lands the Rescue VTOL using the existing Oilrig controls', async ({ page }, info) => {
  await page.addInitScript(() => {
    Element.prototype.requestPointerLock = () => Promise.reject(new Error('Keyboard-only playtest'));
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?offline&aircraft=rescue-vtol&q=low&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Come aboard' }).click();
  await page.evaluate(([x,y,z]) => (window as any).__oilrig.player.teleport([x, y + 0.05, z + 6.3], 0), DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');
  expect(await page.evaluate(() => (window as any).__oilrig.drone.rescue.validate().nacelleCount)).toBe(4);
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  await expect(page.locator('.oh-flight')).toBeVisible();
  await page.keyboard.down('Space');
  await page.waitForFunction(() => (window as any).__oilrig.drone.pose.altitude > 1);
  await page.keyboard.up('Space');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => {
    const { camera, drone } = (window as any).__oilrig;
    return camera.position.distanceTo(drone.group.position) > 13.7;
  });
  await page.evaluate(() => (window as any).__oilrig.ui.setCursorFree(false));
  await page.screenshot({ path: info.outputPath('rescue-flight.png') });
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction(() => (window as any).__oilrig.flight().grounded, undefined, { timeout: 15000 });
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => !(window as any).__oilrig.player.seated);
  expect(errors).toEqual([]);
});

test('edits Manta seat and camera mounts and previews telemetry without moving the airframe', async ({ page }) => {
  await page.goto('/design-studio.html?inspect&environment=studio&view=pilot');
  await page.locator('#parameters-open').click();
  const read = () => page.evaluate(() => {
    const { manta, camera } = (window as any).__designStudio;
    const screen = manta.group.getObjectByName('Pilot flight display');
    let pixels = '';
    screen.material.emissiveNode.traverse((node: any) => {
      if (node.isTextureNode) pixels = node.value.image.toDataURL();
    });
    return { seat: manta.group.getObjectByName('Pilot seat').position.x,
      eye: manta.group.worldToLocal(camera.position.clone()).x, body: manta.group.position.toArray(), pixels };
  });
  const before = await read();
  await page.getByLabel('Altitude').fill('520');
  await page.getByLabel('Vertical speed').fill('-4');
  await page.getByLabel('Heading').fill('142');
  const after = await read();
  expect(after.pixels === before.pixels).toBe(false);
  expect(after.body).toEqual(before.body);
  await page.getByText('Physical layout', { exact: true }).click();
  await page.getByLabel('Position X').fill('-0.48');
  await page.getByLabel('Physical part').selectOption({ label: 'camera · Pilot eye' });
  await page.getByLabel('Position X').fill('-0.52');
  const edited = await read();
  expect(edited.seat).toBeCloseTo(-0.48);
  expect(edited.eye).toBeCloseTo(-0.52);
  await page.getByText('Restore defaults').click();
  expect((await read()).seat).toBeCloseTo(before.seat);
});
