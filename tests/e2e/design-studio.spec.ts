import { studioURL } from './studio.ts';
import { expect, test } from '@playwright/test';
import { DIMS } from '@oilrig/shared';
import { OR04 } from '@oilrig/or-04/definition';

// The Studio shows the game's Manta alongside the archived OR-04 and the Heavy Rescue VTOL.

test('compares the OR-04\'s cabins in place and runs its rotors without a game session', async ({ page }) => {
  const errors: string[] = [];
  const gameRequests: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('websocket', socket => { if (new URL(socket.url()).pathname === '/ws') gameRequests.push(socket.url()); });
  page.on('request', request => { if (/^\/(auth|api)\//.test(new URL(request.url()).pathname)) gameRequests.push(request.url()); });

  await page.goto(studioURL + '/?inspect&model=or-04&view=cabin');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const poseAndLens = () => page.evaluate(() => {
    const { drone, camera } = (window as any).__designStudio;
    return [drone.group.uuid, ...camera.position.toArray(), ...camera.quaternion.toArray(), camera.fov];
  });
  const before = await poseAndLens();
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  expect(await page.evaluate(() => {
    const { drone, original } = (window as any).__designStudio;
    return [original.visible, drone.cabin.group.visible];
  })).toEqual([true, false]);
  expect(await poseAndLens()).toEqual(before);
  await page.getByRole('button', { name: 'Pearl', exact: true }).click();
  expect(await poseAndLens()).toEqual(before);
  await page.getByRole('button', { name: 'Run rotors' }).click();
  await page.waitForFunction(() => (window as any).__designStudio.pose.rotor > 0.44);
  const rotors = () => page.evaluate(() => {
    const { drone } = (window as any).__designStudio;
    return drone.airframe.children.filter((o: any) => o.userData.blades).map((o: any) => ({
      blades: o.userData.blades.visible,
      disc: o.userData.disc.visible,
      spinner: o.children.some((m: any) => m.geometry.type === 'SphereGeometry' && m.visible && m.castShadow),
    }));
  });
  expect(await rotors()).toEqual(Array(4).fill({ blades: false, disc: true, spinner: true }));
  await page.getByRole('button', { name: 'Stop rotors' }).click();
  await page.waitForFunction(() => (window as any).__designStudio.pose.rotor === 0);
  expect(await rotors()).toEqual(Array(4).fill({ blades: true, disc: false, spinner: true }));
  await page.getByRole('button', { name: 'Cutaway' }).click();
  expect(await page.evaluate(() => {
    const { clipped, pearl } = (window as any).__designStudio;
    return [clipped.enabled, pearl.canopy.visible, pearl.group.getObjectByName('Glacier blue bouclé').count];
  })).toEqual([true, false, OR04.seats.length]);
  await expect(page.locator('#environment')).toHaveCount(0);
  await page.getByLabel('Exposure').fill('0.92');
  await expect.poll(() => page.evaluate(() => (window as any).__designStudio.renderer.toneMappingExposure)).toBe(0.92);
  await page.getByRole('button', { name: 'Pilot', exact: true }).click();
  const eye = await page.evaluate(() => {
    const { drone, camera } = (window as any).__designStudio;
    return drone.group.worldToLocal(camera.position.clone()).toArray().map((v: number) => Number(v.toFixed(3)));
  });
  const [x, y, z] = OR04.seats[0];
  expect(eye).toEqual([x, y + OR04.seatedEye, z]);
  await page.getByRole('button', { name: 'Reference', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForFunction(() => (document.querySelector('#reference-image') as HTMLImageElement).naturalWidth > 1000);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.reload();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByRole('button', { name: 'Pilot', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Exposure')).toHaveValue('0.92');
  expect(await page.evaluate(() => (window as any).__designStudio.drone.group.position.toArray())).toEqual([0, 0, 0]);
  expect(errors).toEqual([]);
  expect(gameRequests).toEqual([]);
});

test('the OR-04\'s glazing meets the nose and the interior fittings stay inside the shell', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=or-04');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const fit = await page.evaluate(async ({ body }) => {
    const { section, droneCabinEnvelope: hull } = (window as any).__designStudio;
    const { pearl, drone } = (window as any).__designStudio;
    let clearance = Infinity;
    for (let z = body.nose + 0.001; z < hull.glass.aPillar; z += 0.005) {
      clearance = Math.min(clearance, hull.sillAt(z) - section(z).bottom);
    }
    let inset = Infinity;
    const p = pearl.canopy.getObjectByName('Pearl ceramic lacquer').geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), z = p.getZ(i);
      if (y < hull.sillAt(z)) inset = Math.min(inset, hull.halfWidthAt(y, z) - Math.abs(p.getX(i)));
    }
    const baseInsets = [];
    for (const level of pearl.group.getObjectByName('Four moulded passenger seats').levels) {
      const bases = level.object.getObjectByName('Graphite window seals');
      const points = bases.geometry.attributes.position;
      const matrix = drone.group.matrix.clone(), vertex = drone.group.position.clone();
      let min = Infinity;
      for (let seat = 0; seat < bases.count; seat++) {
        bases.getMatrixAt(seat, matrix);
        for (let i = 0; i < points.count; i++) {
          const { x, y, z } = vertex.fromBufferAttribute(points, i).applyMatrix4(matrix);
          min = Math.min(min, hull.halfWidthAt(y, z) - Math.abs(x));
        }
      }
      baseInsets.push(min);
    }
    return { tip: section(body.nose).bottom, sill: hull.sillAt(body.nose), clearance, inset, baseInsets };
  }, OR04);
  expect(fit.tip).toBeCloseTo(fit.sill, 6);
  expect(fit.clearance).toBeGreaterThan(0);
  expect(fit.inset).toBeGreaterThan(0.005);
  expect(fit.baseInsets).toHaveLength(2);
  for (const inset of fit.baseInsets) expect(inset).toBeGreaterThan(0);
});

test('frames every duct of the OR-04 on a portrait screen and restores the camera after orbiting', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(studioURL + '/?inspect&model=or-04');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const upholsteryLevel = () => page.evaluate(() =>
    (window as any).__designStudio.pearl.group.getObjectByName('Four moulded passenger seats').getCurrentLevel());
  await expect.poll(upholsteryLevel).toBe(1);
  const fit = await page.evaluate(({ armX, armZ, ductY, ductRadius }) => {
    const { drone, camera } = (window as any).__designStudio;
    let maxNDC = 0;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < 48; i++) {
      const angle = i * Math.PI / 24;
      const p = camera.position.clone().set(sx * armX + Math.sin(angle) * (ductRadius + 0.17), ductY, sz * armZ + Math.cos(angle) * (ductRadius + 0.17));
      drone.group.localToWorld(p).project(camera);
      maxNDC = Math.max(maxNDC, Math.abs(p.x), Math.abs(p.y));
    }
    return maxNDC;
  }, OR04);
  expect(fit).toBeLessThan(1);
  const eye = () => page.evaluate(() => (window as any).__designStudio.camera.position.toArray());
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

test('fits the OR-04\'s flight graphics to the physical dimensions of the central insert', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=or-04&view=pilot');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const panel = await page.evaluate(() => {
    const { camera, pearl } = (window as any).__designStudio;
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
    const lens = camera.clone();
    const fits = (aspect: number, fov: number) => {
      lens.aspect = aspect;
      lens.fov = fov;
      lens.updateProjectionMatrix();
      return pearl.displayFits(lens);
    };
    return {
      arc: length(midRow), height: length(midColumn), textureAspect,
      wide: fits(16 / 9, 55), tight: fits(4 / 3, 55), tablet: fits(4 / 3, 72), portrait: fits(390 / 844, 72),
    };
  });
  // The asymmetric insert ends just beyond the centreline to fit the pilot's 55° view.
  expect(panel.arc).toBeCloseTo(1.22, 2);
  expect(panel.height).toBeCloseTo(0.17, 2);
  expect(Math.abs(panel.arc / panel.height - panel.textureAspect)).toBeLessThan(0.025);
  expect(panel).toMatchObject({ wide: true, tight: false, tablet: true, portrait: false });
});

test('the OR-04 clears the pilot sightline and control space with all four seats pointing forward', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=or-04&view=pilot');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const fit = await page.evaluate(async () => {
    const { camera, drone, pearl } = (window as any).__designStudio;
    const { droneCabinEnvelope } = (window as any).__designStudio;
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
  const expected = OR04.seats.map(([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  expect(fit.mounts).toEqual([expected, expected]);
  expect(fit.frontEdge).toBeGreaterThan(OR04.seats[0][2]);
  expect(fit.joystickVertices).toBe(0);
  expect(Number.isFinite(fit.mountClearance)).toBe(true);
  expect(fit.mountClearance).toBeGreaterThanOrEqual(0);
  expect(fit.direction[0]).toBeCloseTo(0, 6);
  expect(fit.direction[1]).toBeCloseTo(Math.sin(OR04.boardingPitch), 6);
  expect(fit.direction[2]).toBeCloseTo(-Math.cos(OR04.boardingPitch), 6);
  expect(fit.fov).toBe(72);
});

test('interior cameras look in the direction of the drag', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=manta&view=pilot');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const angles = () => page.evaluate(() => {
    const { camera } = (window as any).__designStudio;
    const { x, y } = camera.rotation.clone().reorder('YXZ');
    return { pitch: x, yaw: y };
  });
  for (const view of ['Pilot', 'Passenger', 'Cabin', 'Seating']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    const before = await angles();
    await page.mouse.move(600, 350);
    await page.mouse.down();
    await page.mouse.move(680, 290);
    await page.mouse.up();
    const after = await angles();
    // In Three.js a right turn decreases yaw, and looking up increases pitch.
    expect(after.yaw).toBeLessThan(before.yaw);
    expect(after.pitch).toBeGreaterThan(before.pitch);
  }
});

test('opens on the Manta, the game\'s two-seater, and keeps the OR-04 with both of its cabins', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(studioURL + '/?inspect');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(button('Manta')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Manta' })).toBeVisible();
  await expect(page.locator('.registration')).toHaveText(/TWO SEATS/);
  await expect(button('Original')).toBeHidden();
  await expect(button('Passenger')).toBeVisible();
  const fit = await page.evaluate(async () => {
    const { drone, manta, camera } = (window as any).__designStudio;
    const { sill, halfWidthAt } = (window as any).__designStudio;
    const cockpit = manta.group.getObjectByName('Manta cabin');
    const screen = cockpit.getObjectByName('Pilot flight display');
    screen.geometry.computeBoundingBox();
    const glass = screen.geometry.boundingBox;
    // What the display shows is the game's live panel: a canvas the shape of the glass, drawn on.
    let picture = 0, lit = false;
    screen.material.emissiveNode.traverse((node: any) => {
      if (!node.isTextureNode) return;
      const canvas = node.value.image as HTMLCanvasElement;
      picture = canvas.width / canvas.height;
      lit = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.some((v, i) => i % 4 === 3 && v > 0);
    });
    const vertex = camera.position.clone();
    let lowerHullClearance = Infinity;
    let forwardObstructions = 0;
    cockpit.updateWorldMatrix(true, true);
    const inverse = manta.group.matrixWorld.clone().invert();
    cockpit.traverse((mesh: any) => {
      if (!mesh.isMesh) return;
      const p = mesh.geometry.attributes.position;
      const local = inverse.clone().multiply(mesh.matrixWorld);
      for (let i = 0; i < p.count; i++) {
        const { x, y, z } = vertex.fromBufferAttribute(p, i).applyMatrix4(local);
        if (y < sill(z)) lowerHullClearance = Math.min(lowerHullClearance, halfWidthAt(y, z) - Math.abs(x));
        // Keep the space above the dashboard ahead of both seats free of posts.
        if (z < -0.8 && y > 1.49) forwardObstructions++;
      }
    });
    return {
      lowerHullClearance,
      forwardObstructions,
      or04: drone === undefined ? null : drone.group.visible,
      manta: manta.group.visible,
      fans: manta.rotor.units.map((u: any) => [u.blades.position.x, u.blades.position.y, u.blades.position.z, u.blades.scale.x]),
      seats: cockpit.children.filter((o: any) => o.name.endsWith(' seat')).map((o: any) => o.position.x),
      displayRight: glass.max.x,
      glass: (glass.max.x - glass.min.x) / (glass.max.y - glass.min.y),
      picture,
      lit,
      displays: cockpit.getObjectsByProperty('name', 'Pilot flight display').length,
    };
  });
  // The OR-04 is not built until it is asked for.
  expect(fit).toMatchObject({ or04: null, manta: true, displays: 1, lit: true });
  expect(fit.lowerHullClearance).toBeGreaterThanOrEqual(0);
  expect(fit.forwardObstructions).toBe(0);
  // Its seats and fans are where DIMS.DRONE says, which is what the game collides with and sits people in.
  expect(fit.seats).toEqual(DIMS.DRONE.seats.map(([x]) => x));
  expect(fit.fans.map(([x, , z, r]: number[]) => [x, z, r]).sort()).toEqual(
    DIMS.DRONE.fans.flatMap(f => [[-f.x, f.z, f.radius], [f.x, f.z, f.radius]]).sort());
  for (const [, y] of fit.fans) expect(y).toBeCloseTo(DIMS.DRONE.fans[0].y, 1);
  expect(fit.displayRight).toBeLessThan(0);
  expect(Math.abs(fit.picture - fit.glass)).toBeLessThan(0.05);
  await button('Run rotors').click();
  await page.waitForFunction(() => (window as any).__designStudio.manta.rotor.units.every((u: any) => u.disc.visible && !u.blades.visible));
  await button('Stop rotors').click();
  await page.waitForFunction(() => (window as any).__designStudio.manta.rotor.units.every((u: any) => !u.disc.visible && u.blades.visible));
  await button('Cutaway').click();
  expect(await page.evaluate(() => (window as any).__designStudio.manta.canopy.visible)).toBe(false);
  for (const view of ['Cabin', 'Pilot', 'Passenger']) {
    await button(view).click();
    expect(await page.evaluate(() => (window as any).__designStudio.manta.canopy.visible)).toBe(true);
  }
  // From a seat, the eye is where the game puts whoever sits there.
  const eye = () => page.evaluate(() => {
    const { manta, camera } = (window as any).__designStudio;
    return manta.group.worldToLocal(camera.position.clone()).toArray().map((v: number) => Number(v.toFixed(3)));
  });
  for (const [i, view] of ['Pilot', 'Passenger'].entries()) {
    await button(view).click();
    const [x, y, z] = DIMS.DRONE.seats[i];
    expect(await eye()).toEqual([x, y + DIMS.DRONE.seatedEye, z]);
  }
  await page.reload();
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true');
  await expect(button('Manta')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Passenger')).toHaveAttribute('aria-pressed', 'true');
  await button('Reference').click();
  await page.locator('#reference-image').evaluate((image: HTMLImageElement) => image.decode());
  await expect(page.locator('#reference-image')).toHaveAttribute('alt', /Manta.*passenger/);
  await page.keyboard.press('Escape');
  // The archived four-seater: it has no passenger view, and two cabins to compare.
  await button('OR-04').click();
  await expect(page.getByRole('heading', { name: 'OR-04 air taxi' })).toBeVisible();
  await expect(page.locator('.registration')).toHaveText(/ARCHIVE/);
  await expect(button('Passenger')).toBeHidden();
  await expect(button('Pilot')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Pearl')).toHaveAttribute('aria-pressed', 'true');
  await button('Original').click();
  await button('Manta').click();
  await expect(button('Original')).toBeHidden();
  await button('OR-04').click();
  await expect(button('Original')).toHaveAttribute('aria-pressed', 'true');
  await button('Pearl').click();
  const currentId = await page.evaluate(() => (window as any).__designStudio.drone.group.uuid);
  await button('Manta').click();
  await button('Aft').click();
  await button('OR-04').click();
  await expect(button('Aircraft')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => {
    const { drone, manta } = (window as any).__designStudio;
    return [drone.group.uuid, drone.group.visible, drone.cabin.group.visible, manta.group.visible];
  })).toEqual([currentId, true, true, false]);
  expect(errors).toEqual([]);
});

test('frames every fan of the Manta on a portrait screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(studioURL + '/?inspect');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  for (const view of ['Aircraft', 'Aft']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    const fit = await page.evaluate(({ fans, fanRim }) => {
      const { manta, camera } = (window as any).__designStudio;
      camera.updateMatrixWorld();
      let maxNDC = 0;
      for (const side of [-1, 1]) for (const f of fans) for (let i = 0; i < 48; i++) {
        const angle = i * Math.PI / 24, r = f.radius + fanRim.width;
        const p = camera.position.clone().set(side * f.x + Math.sin(angle) * r, f.y, f.z + Math.cos(angle) * r);
        manta.group.localToWorld(p).project(camera);
        maxNDC = Math.max(maxNDC, Math.abs(p.x), Math.abs(p.y));
      }
      return maxNDC;
    }, DIMS.DRONE);
    expect(fit).toBeLessThan(1);
    expect(fit).toBeGreaterThan(0.7);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Manta has four separate Wishbone rings with clearance for the spinning blades', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=manta');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const rings = await page.evaluate(() => {
    const { manta } = (window as any).__designStudio;
    const guard = manta.group.getObjectByName('Graphite fan guards').geometry.attributes.position;
    const units = manta.rotor.units;
    // Measure the actual mesh around each hub, including the full sweep of a blade.
    const measured = units.map(({ blades, solid, disc }: any) => {
      const hub = blades.position;
      const p = solid.children[0].geometry.attributes.position;
      let reach = disc.geometry.parameters.radius * disc.scale.x;
      for (let i = 0; i < p.count; i++) {
        reach = Math.max(reach, Math.hypot(p.getX(i), p.getZ(i)) * blades.scale.x);
      }
      const sectors = new Set<number>();
      let inner = Infinity, outer = 0;
      for (let i = 0; i < guard.count; i++) {
        const x = guard.getX(i) - hub.x, z = guard.getZ(i) - hub.z;
        const r = Math.hypot(x, z);
        if (units.some(({ blades: other }: any) => other !== blades &&
          Math.hypot(guard.getX(i) - other.position.x, guard.getZ(i) - other.position.z) < r)) continue;
        sectors.add(Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 1) * 36) % 36);
        inner = Math.min(inner, r);
        outer = Math.max(outer, r);
      }
      return { hub, sectors: sectors.size, clearance: inner - reach, width: outer - inner, outer };
    });
    return measured.map((ring: any) => {
      const gap = Math.min(...measured.filter((other: any) => other !== ring)
        .map((other: any) => ring.hub.distanceTo(other.hub) - ring.outer - other.outer));
      return { sectors: ring.sectors, clearance: ring.clearance, width: ring.width, gap };
    });
  });
  expect(rings).toHaveLength(4);
  for (const ring of rings) {
    expect(ring.sectors).toBe(36);
    expect(ring.clearance).toBeGreaterThan(0);
    expect(ring.width).toBeLessThan(0.15);
    expect(ring.gap).toBeGreaterThan(0);
  }
  await page.getByRole('button', { name: 'Reference', exact: true }).click();
  await page.locator('#reference-image').evaluate((img: HTMLImageElement) => img.decode());
  await expect(page.locator('#reference-image')).toHaveAttribute('src', /wishbone\.webp/);
});

test('Design Studio keeps the same camera and lighting across bright and dim lighting and reload', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(studioURL + '/?inspect&model=manta');
  const ready = () => expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const cameraPose = () => page.evaluate(() => {
    const { camera } = (window as any).__designStudio;
    return [...camera.position.toArray(), ...camera.quaternion.toArray(), camera.fov];
  });
  await ready();
  await expect(page).toHaveTitle('Manta · Oilrig Design Studio');
  await expect(page.locator('.section-name')).toHaveText('Design Studio');
  await expect(button('Bright')).toHaveAttribute('aria-pressed', 'true');
  const initial = await cameraPose();
  await button('Dim').click();
  await expect(page).toHaveURL(/time=night/);
  await expect(button('Dim')).toHaveAttribute('aria-pressed', 'true');
  expect(await cameraPose()).toEqual(initial);
  await expect(page.locator('#environment')).toHaveCount(0);
  await page.getByLabel('Exposure').fill('0.92');
  await expect.poll(() => page.evaluate(() => (window as any).__designStudio.renderer.toneMappingExposure)).toBe(0.92);
  await button('Aft').click();
  await page.reload();
  await ready();
  await expect(button('Dim')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Aft')).toHaveAttribute('aria-pressed', 'true');
  const light = await page.evaluate(() => {
    const { manta, scene } = (window as any).__designStudio;
    const headlights = manta.group.getObjectsByProperty('isSpotLight', true);
    const rear = manta.group.getObjectByName('Tail light spill');
    return {
      lights: headlights.length,
      beams: headlights.every((l: any) => l.intensity > 0 && l.target.position.z < l.position.z &&
        l.target.position.y < l.position.y && l.target.parent === l.parent),
      red: rear.intensity > 0 && rear.color.r > 10 * rear.color.g,
      room: scene.environmentIntensity,
    };
  });
  expect(light).toMatchObject({ lights: 2, beams: true, red: true });
  await button('Bright').click();
  await expect(page).not.toHaveURL(/time=night/);
  await expect.poll(() => page.evaluate(() => (window as any).__designStudio.scene.environmentIntensity))
    .toBeGreaterThan(light.room);
  await button('OR-04').click();
  await expect(page).toHaveTitle('OR-04 · Oilrig Design Studio');
  expect(await page.evaluate(() => {
    const { scene, manta } = (window as any).__designStudio;
    const lamps: string[] = [];
    scene.traverseVisible((o: any) => {
      if (o.isLight && manta.group.getObjectById(o.id)) lamps.push(o.name);
    });
    return lamps;
  })).toEqual([]);
  expect(errors).toEqual([]);
});

test('Manta glazing meets the hull at every sill vertex and the red lens spans the tail', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=manta');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const fit = await page.evaluate(() => {
    const { manta } = (window as any).__designStudio;
    const frame = manta.group.getObjectByName('Manta airframe');
    const hull = frame.getObjectByName('Midnight petrol lacquer').geometry.attributes;
    const glass = manta.canopy.geometry.attributes;
    const key = (p: any, i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map(n => Math.round(n * 1e5)).join();
    const sill = new Set<string>();
    for (let i = 0; i < hull.position.count; i++) {
      if (hull.uv.getX(i) === 0 || hull.uv.getX(i) === 1) sill.add(key(hull.position, i));
    }
    let matched = 0, gaps = 0;
    for (let i = 0; i < glass.position.count; i++) {
      if (glass.uv.getX(i) !== 0 && glass.uv.getX(i) !== 1) continue;
      if (sill.has(key(glass.position, i))) matched++;
      else gaps++;
    }
    const lens = frame.getObjectByName('Continuous tail light').geometry;
    const x = lens.attributes.position;
    const centre = new Set<number>();
    // The same centre vertices must be used by triangles on both halves.
    const left = new Set<number>(), right = new Set<number>();
    for (let i = 0; i < lens.index.count; i += 3) {
      const tri = [0, 1, 2].map(j => lens.index.getX(i + j));
      for (const j of tri) {
        if (Math.abs(x.getX(j)) > 1e-5) continue;
        if (tri.some(k => x.getX(k) < 0)) left.add(j);
        if (tri.some(k => x.getX(k) > 0)) right.add(j);
        if (left.has(j) && right.has(j)) centre.add(j);
      }
    }
    return { matched, gaps, continuous: centre.size };
  });
  expect(fit.matched).toBeGreaterThan(0);
  expect(fit.gaps).toBe(0);
  expect(fit.continuous).toBeGreaterThan(0);
});

test('frames the Rescue VTOL on six tires and runs its rotors in the studio', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(studioURL + '/?inspect&model=rescue-vtol');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  await expect(page.locator('[data-model="rescue-vtol"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const bounds = await page.evaluate(() => (window as any).__designStudio.rescueVTOL.validate());
  expect(bounds.isGrounded).toBe(true);
  expect(bounds.dimensions.z).toBeCloseTo(12, 3);
  for (const view of ['aircraft', 'front', 'profile', 'top', 'rear']) {
    await page.locator(`[data-view="${view}"]`).click();
    const fit = await page.evaluate(() => {
      const { rescueVTOL: { group }, camera } = (window as any).__designStudio;
      camera.updateMatrixWorld();
      group.updateWorldMatrix(true, true);
      const point = camera.position.clone();
      const ground = group.getWorldPosition(point).y;
      const contacts: number[] = [];
      let maxNDC = 0;
      group.traverseVisible((mesh: any) => {
        if (!mesh.isMesh) return;
        const vertices = mesh.geometry.attributes.position;
        let minY = Infinity;
        for (let i = 0; i < vertices.count; i++) {
          point.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld);
          minY = Math.min(minY, point.y);
          point.project(camera);
          maxNDC = Math.max(maxNDC, Math.abs(point.x), Math.abs(point.y));
        }
        if (mesh.name.startsWith('Tire_')) contacts.push(minY - ground);
      });
      return { maxNDC, contacts };
    });
    expect(fit.maxNDC, view).toBeLessThan(1);
    expect(fit.contacts).toHaveLength(6);
    for (const height of fit.contacts) expect(Math.abs(height)).toBeLessThan(0.002);
  }
  const angle = () => page.evaluate(() =>
    (window as any).__designStudio.rescueVTOL.group.getObjectByName('Rotor_Assembly').rotation.y);
  const parked = await angle();
  await page.getByRole('button', { name: 'Run rotors' }).click();
  await expect.poll(angle).not.toBe(parked);
  await page.getByRole('button', { name: 'Tilt 30°' }).click();
  await expect(page).toHaveURL(/tilt=forward/);
  const tilt = () => page.evaluate(() =>
    (window as any).__designStudio.rescueVTOL.group.getObjectByName('Nacelle_FL').rotation.x);
  expect(await tilt()).toBeCloseTo(-Math.PI / 6);
  await page.getByRole('button', { name: 'Hover', exact: true }).click();
  expect(Math.abs(await tilt())).toBe(0);
  await page.getByRole('button', { name: 'Stop rotors' }).click();
  await page.getByRole('button', { name: 'Reference', exact: true }).click();
  await page.locator('#reference-image').evaluate((image: HTMLImageElement) => image.decode());
});

test('Rescue VTOL fill follows world up and stays off the stage', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&model=rescue-vtol');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const sample = () => page.evaluate(() => {
    const { rescueVTOL, scene: stage, camera, renderer } = (window as any).__designStudio;
    // Isolate the fill from reflections, shadows and stage lights. Use the floor as
    // a flat test card at the origin, with a neutral copy of the shroud's olive paint.
    const scene = new stage.constructor();
    const card = stage.children.find((o: any) => o.geometry?.type === 'CircleGeometry').clone();
    const floor = card.material;
    card.material = rescueVTOL.group.getObjectByName('Shroud_Ring').material[1].clone();
    card.material.color.set(0xffffff);
    card.material.metalness = 0;
    scene.add(card);
    const eye = camera.clone();
    const pixels = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const canvas = renderer.domElement;
    const read = (x: number, y: number) => {
      card.rotation.set(x, y, 0);
      eye.position.set(0, 0, 2).applyQuaternion(card.quaternion).add(card.position);
      eye.quaternion.copy(card.quaternion);
      renderer.render(scene, eye);
      pixels.drawImage(canvas, canvas.width / 2, canvas.height / 2, 1, 1, 0, 0, 1, 1);
      return Array.from(pixels.getImageData(0, 0, 1, 1).data.slice(0, 3));
    };
    const angle = Math.PI / 2;
    const sky = read(-angle, 0), ground = read(angle, 0);
    const left = read(0, -angle), right = read(0, angle);
    card.material.dispose();
    card.material = floor;
    return { sky, ground, left, right, floor: read(-angle, 0), lights: stage.getObjectsByProperty('isHemisphereLight', true).length };
  });
  const day = await sample();
  await page.locator('[data-time="night"]').click();
  await page.waitForFunction(() => (window as any).__designStudio.scene.environmentIntensity < 0.5);
  const night = await sample();
  for (const { sky, ground, left, right, floor, lights } of [day, night]) {
    expect(sky[2]).toBeGreaterThan(sky[0]);
    expect(ground[0]).toBeGreaterThan(ground[2]);
    expect(left).toEqual(right);
    expect(floor).toEqual([0, 0, 0]);
    expect(lights).toBe(0);
  }
  expect(night.sky[2]).toBeLessThan(day.sky[2]);
});

test('reviews each character with independent camera presets on a portrait screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(studioURL + '/?model=skipper');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  for (const name of ['Skipper', 'Fiddler', 'Courier', 'Medusa', 'Heron']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('h1')).toHaveText(name);
    await expect(page.locator('#models [aria-pressed=true]')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#rotors')).toBeHidden();
    await expect(page.locator('#reference-open')).toBeHidden();
    for (const view of ['body', 'front', 'profile', 'rear']) {
      await page.locator(`[data-view="${view}"]`).click();
      const params = new URL(page.url()).searchParams;
      expect(params.get('model')).toBe(name.toLowerCase());
      expect(params.get('view')).toBe(view);
    }
  }
  await page.reload();
  await expect(page.locator('[data-model="heron"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-view="rear"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-model="manta"]').click();
  await expect(page.locator('[data-view="aircraft"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#rotors')).toBeVisible();
});

test('character motion blends, pauses, resumes and survives reload independently of aircraft rotors', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(studioURL + '/?inspect&model=skipper');
  await expect(page.locator('#stage')).toHaveAttribute('data-ready', 'true', { timeout: 60000 });
  const playback = page.locator('#playback');
  const idle = page.locator('[data-motion="idle"]');
  const move = page.locator('[data-motion="move"]');
  await expect(playback).toHaveText('Play');
  await expect(idle).toHaveAttribute('aria-pressed', 'true');
  const pose = () => page.evaluate(() => {
    const matrices: number[] = [];
    (window as any).__designStudio.scene.traverseVisible((node: any) => {
      if (node.isMesh && node.castShadow) matrices.push(...node.matrixWorld.elements);
    });
    return matrices;
  });
  for (const id of ['skipper', 'fiddler', 'courier', 'medusa', 'heron']) {
    await page.locator(`[data-model="${id}"]`).click();
    await idle.click();
    const start = await pose();
    expect(start.length).toBeGreaterThan(0);
    await expect.poll(pose).not.toEqual(start);
    await move.click();
    await expect(page).toHaveURL(/motion=move/);
    const moving = await pose();
    await expect.poll(pose).not.toEqual(moving);
    await playback.click();
    await expect(playback).toHaveText('Play');
    const frozen = await pose();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await pose()).toEqual(frozen);
  }
  await page.reload();
  await expect(move).toHaveAttribute('aria-pressed', 'true');
  await expect(playback).toHaveText('Play');
  await playback.click();
  await expect(playback).toHaveText('Pause');
  await page.locator('[data-model="manta"]').click();
  await expect(page.locator('#motion')).toBeHidden();
  await expect(page).not.toHaveURL(/motion=move/);
  await expect(page.locator('#rotors')).toHaveAttribute('aria-label', 'Run rotors');
});

test('edits Manta seat and camera mounts and previews telemetry without moving the airframe', async ({ page }) => {
  await page.goto(studioURL + '/?inspect&view=pilot');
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
