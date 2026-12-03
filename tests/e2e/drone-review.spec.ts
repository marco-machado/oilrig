import { expect, test } from '@playwright/test';
import { DIMS } from '@oilrig/shared';

test('compares cabins in place and exercises the real drone without a game session', async ({ page }) => {
  const errors: string[] = [];
  const gameRequests: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('websocket', socket => { if (new URL(socket.url()).pathname === '/ws') gameRequests.push(socket.url()); });
  page.on('request', request => { if (/^\/(auth|api)\//.test(new URL(request.url()).pathname)) gameRequests.push(request.url()); });

  await page.goto('/drone.html?inspect&view=cabin');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const poseAndLens = () => page.evaluate(() => {
    const { drone, camera } = (window as any).__droneReview;
    return [drone.group.uuid, ...camera.position.toArray(), ...camera.quaternion.toArray(), camera.fov];
  });
  const before = await poseAndLens();
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  expect(await page.evaluate(() => {
    const { drone, original } = (window as any).__droneReview;
    return [original.visible, drone.cabin.group.visible];
  })).toEqual([true, false]);
  expect(await poseAndLens()).toEqual(before);
  await page.getByRole('button', { name: 'In game', exact: true }).click();
  expect(await poseAndLens()).toEqual(before);
  await page.getByRole('button', { name: 'Run rotors' }).click();
  await page.waitForFunction(() => (window as any).__droneReview.pose.rotor > 0.44);
  await page.getByRole('button', { name: 'Stop rotors' }).click();
  await page.waitForFunction(() => (window as any).__droneReview.pose.rotor === 0);
  await page.getByRole('button', { name: 'Cutaway' }).click();
  expect(await page.evaluate(() => {
    const { clipped, pearl } = (window as any).__droneReview;
    return [clipped.enabled, pearl.canopy.visible, pearl.group.getObjectByName('Glacier blue bouclé').count];
  })).toEqual([true, false, DIMS.DRONE.seats.length]);
  await page.getByLabel('Review environment').selectOption('studio');
  await page.getByRole('button', { name: 'Pilot', exact: true }).click();
  const eye = await page.evaluate(() => {
    const { drone, camera } = (window as any).__droneReview;
    return drone.group.worldToLocal(camera.position.clone()).toArray().map((v: number) => Number(v.toFixed(3)));
  });
  const [x, y, z] = DIMS.DRONE.seats[0];
  expect(eye).toEqual([x, y + DIMS.DRONE.seatedEye, z]);
  await page.getByRole('button', { name: 'Reference', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForFunction(() => (document.querySelector('#reference-image') as HTMLImageElement).naturalWidth > 1000);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.reload();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('button', { name: 'Pilot', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Review environment')).toHaveValue('studio');
  expect(errors).toEqual([]);
  expect(gameRequests).toEqual([]);
});

test('frames every duct on a portrait screen and restores the camera after orbiting', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/drone.html?inspect&environment=studio');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const upholsteryLevel = () => page.evaluate(() =>
    (window as any).__droneReview.pearl.group.getObjectByName('Four moulded passenger seats').getCurrentLevel());
  await expect.poll(upholsteryLevel).toBe(1);
  const fit = await page.evaluate(({ armX, armZ, ductY, ductRadius }) => {
    const { drone, camera } = (window as any).__droneReview;
    let maxNDC = 0;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < 48; i++) {
      const angle = i * Math.PI / 24;
      const p = camera.position.clone().set(sx * armX + Math.sin(angle) * (ductRadius + 0.17), ductY, sz * armZ + Math.cos(angle) * (ductRadius + 0.17));
      drone.group.localToWorld(p).project(camera);
      maxNDC = Math.max(maxNDC, Math.abs(p.x), Math.abs(p.y));
    }
    return maxNDC;
  }, DIMS.DRONE);
  expect(fit).toBeLessThan(1);
  const eye = () => page.evaluate(() => (window as any).__droneReview.camera.position.toArray());
  const start = await eye();
  await page.mouse.move(100, 290);
  await page.mouse.down();
  await page.mouse.move(230, 350, { steps: 12 });
  await page.mouse.up();
  expect(await eye()).not.toEqual(start);
  await page.getByRole('button', { name: 'Reset camera' }).click();
  expect(await eye()).toEqual(start);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', { name: 'Cabin', exact: true }).click();
  await expect.poll(upholsteryLevel).toBe(0);
});

test('fits the flight graphics to the physical dimensions of the central insert', async ({ page }) => {
  await page.goto('/drone.html?inspect&environment=studio&view=cabin');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const panel = await page.evaluate(() => {
    const { camera, pearl } = (window as any).__droneReview;
    const screen = pearl.group.getObjectByName('Panoramic flight display');
    const { position, uv } = screen.geometry.attributes;
    const point = camera.position.clone();
    const midRow: typeof point[] = [], midColumn: typeof point[] = [];
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      if (Math.abs(uv.getY(i) - 0.5) < 0.0001) midRow.push(point.clone());
      if (Math.abs(uv.getX(i) - 0.5) < 0.0001) midColumn.push(point.clone());
    }
    const length = (points: typeof midRow) => points.slice(1).reduce((sum, p, i) => sum + p.distanceTo(points[i]), 0);
    let textureAspect = 0;
    screen.material.emissiveNode.traverse((node: any) => {
      if (node.isTextureNode) textureAspect = node.value.image.width / node.value.image.height;
    });
    return { arc: length(midRow), faceAspect: length(midRow) / length(midColumn), textureAspect };
  });
  expect(panel.arc).toBeGreaterThan(1.48);
  expect(panel.arc).toBeLessThan(1.60);
  expect(panel.faceAspect).toBeGreaterThan(8.8);
  expect(panel.faceAspect).toBeLessThan(9.6);
  expect(Math.abs(panel.faceAspect - panel.textureAspect)).toBeLessThan(0.025);
});

test('clears the pilot sightline and control space with all four seats pointing forward', async ({ page }) => {
  await page.goto('/drone.html?inspect&environment=studio&view=pilot');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const fit = await page.evaluate(async () => {
    const { camera, drone, pearl } = (window as any).__droneReview;
    const source = '/src/world/drone.ts';
    const { droneCabinEnvelope } = await import(source);
    const direction = camera.getWorldDirection(camera.position.clone()).applyQuaternion(drone.group.quaternion.clone().invert());
    const levels = pearl.group.getObjectByName('Four moulded passenger seats').levels;
    const mounts = levels.map((level: any) => {
      const shells = level.object.getObjectByName('Pearl ceramic lacquer');
      return Array.from({ length: shells.count }, (_, i) => {
        const matrix = drone.group.matrix.clone();
        shells.getMatrixAt(i, matrix);
        return matrix.elements.map((n: number) => Number(n.toFixed(4)));
      });
    });
    let frontEdge = Infinity, joystickVertices = 0, mountClearance = Infinity;
    for (const mesh of pearl.canopy.children) {
      const p = mesh.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) frontEdge = Math.min(frontEdge, p.getZ(i));
    }
    for (const mesh of pearl.group.getObjectByName('Cabin surround').children) {
      const p = mesh.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        if (x > -1.035 && x < -0.942 && y > 1.338 && y < 1.53 && z > -0.74 && z < -0.55) joystickVertices++;
      }
    }
    const p = drone.rotorArms.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      if (z < -0.60 && z > -1.45 && Math.abs(x) < 1.22) mountClearance = Math.min(mountClearance, p.getY(i) - droneCabinEnvelope.roofAt(x, z));
    }
    return { mounts, frontEdge, joystickVertices, mountClearance, direction: direction.toArray(), fov: camera.fov };
  });
  const expected = DIMS.DRONE.seats.map(([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  expect(fit.mounts).toEqual([expected, expected]);
  expect(fit.frontEdge).toBeGreaterThan(DIMS.DRONE.seats[0][2]);
  expect(fit.joystickVertices).toBe(0);
  expect(Number.isFinite(fit.mountClearance)).toBe(true);
  expect(fit.mountClearance).toBeGreaterThanOrEqual(0);
  expect(fit.direction[0]).toBeCloseTo(0, 6);
  expect(fit.direction[1]).toBeCloseTo(Math.sin(DIMS.DRONE.boardingPitch), 6);
  expect(fit.direction[2]).toBeCloseTo(-Math.cos(DIMS.DRONE.boardingPitch), 6);
  expect(fit.fov).toBe(72);
});
