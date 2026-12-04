import { expect, test } from '@playwright/test';
import { DIMS, PLAYER } from '@oilrig/shared';

// Loads the world offline from a fixed camera at each quality preset and checks that it
// actually renders: WebGPU initialises, frames advance, nothing errors, and frame time
// stays within a (deliberately generous, headless) budget.

const PRESETS = ['low', 'medium', 'high', 'ultra'] as const;

for (const q of PRESETS) {
  test(`renders cleanly at ${q} quality`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`/?offline&cam=aerial&hour=11&weather=fair&q=${q}`);
    await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 20, undefined, { timeout: 60_000 });
    expect(await page.locator('.fatal').count()).toBe(0);
    const f0 = await page.evaluate(() => (window as any).__oilrig.stats.frames);
    const t0 = Date.now();
    await page.waitForTimeout(4000);
    const f1 = await page.evaluate(() => (window as any).__oilrig.stats.frames);
    const msPerFrame = (Date.now() - t0) / Math.max(1, f1 - f0);
    console.log(`${q}: ${(f1 - f0)} frames in 4 s → ${msPerFrame.toFixed(1)} ms/frame`);
    expect(f1 - f0).toBeGreaterThan(8);
    expect(msPerFrame).toBeLessThan(250);
    expect(errors).toEqual([]);
  });
}

test('remote crew render with independent poses and shirt colors on shared geometry', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?offline&cam=deck&hour=11&weather=fair&q=high');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 20);
  const bodies = await page.evaluate(async () => {
    const { avatars, camera } = (window as any).__oilrig;
    const direction = camera.getWorldDirection(camera.position.clone());
    const feet = camera.position.clone().addScaledVector(direction, 4);
    feet.y -= 1;
    for (const [id, color] of [['first', '#317ba1'], ['second', '#d98c36']]) {
      avatars.add({ id, name: id, color, kind: 'human' });
      avatars.snapshot(Date.now(), [{ id, p: feet.toArray(), yaw: 0, pitch: 0.5, speed: id === 'first' ? 0 : 6, grounded: true }]);
      feet.x += 0.6;
    }
    const [a, b] = avatars.group.children.map((root: any) => root.getObjectByProperty('isSkinnedMesh', true));
    let seen = false;
    a.onAfterRender = () => { seen = true; };
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    // Advance through the blend. The run clip originally placed the hips a metre ahead.
    avatars.update(Date.now(), 0.1);
    const hips = (mesh: any) => mesh.skeleton.getBoneByName('mixamorigHips').position;
    const result = {
      seen,
      shared: a.geometry === b.geometry,
      independent: a.skeleton !== b.skeleton && hips(a).y > hips(b).y,
      centered: Math.hypot(hips(b).x, hips(b).z) < 0.001,
      shirts: [a.material.color.getHexString(), b.material.color.getHexString()],
    };
    avatars.clear();
    return result;
  });
  expect(bodies).toEqual({ seen: true, shared: true, independent: true, centered: true, shirts: ['317ba1', 'd98c36'] });
  expect(errors).toEqual([]);
});

test('the stepping foot reaches the deck at each sound cue in the player model', async ({ page }) => {
  await page.goto('/?offline&cam=deck&hour=11&weather=fair&q=low');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5);
  const result = await page.evaluate(({ walkSpeed, runSpeed }) => {
    const { avatars, player } = (window as any).__oilrig;
    const { gait } = player;
    const pose = { p: [0, 0, 0], yaw: 0, pitch: 0, gait };
    const hits: number[] = [];
    let reach = 0, split = 0, drift = 0;
    let plant: { frame: number; side: string; z: number } | null = null;
    // Sample the real rig synchronously so a slow GPU cannot skip a contact.
    for (const speed of [walkSpeed, runSpeed]) {
      for (let i = 0; i < 240; i++) {
        const hit = gait.advance(speed, 1 / 120);
        avatars.showSelf('#317ba1', pose, 1 / 120);
        const root = avatars.group.children[0];
        const joint = (name: string) => root.getObjectByName('mixamorig' + name).getWorldPosition(root.position.clone());
        if (hit) {
          const side = hits.length % 2 === 0 ? 'Left' : 'Right';
          const foot = joint(side + 'Foot');
          hits.push(foot.y);
          if (speed === runSpeed && i > 30) plant = { frame: i, side, z: foot.z };
        }
        if (speed !== runSpeed || i <= 30) continue;
        reach = Math.max(reach, Math.abs(joint('LeftHand').x), Math.abs(joint('RightHand').x));
        split = Math.max(split, Math.abs(joint('LeftFoot').z - joint('RightFoot').z));
        // During the first 58 ms of stance the ankle should cancel forward travel.
        if (plant && i - plant.frame <= 7) {
          const travel = (i - plant.frame) * speed / 120;
          drift = Math.max(drift, Math.abs(joint(plant.side + 'Foot').z - plant.z - travel));
        }
      }
    }
    return { hits, reach, split, drift };
  }, PLAYER);
  expect(result.hits).toHaveLength(12); // Five walking and seven running contacts.
  expect(result.reach).toBeLessThan(0.3);
  expect(result.split).toBeGreaterThan(0.86);
  expect(result.drift).toBeLessThan(0.02);
  // The ankle joint is about 12 cm above the sole on this rig.
  for (const height of result.hits) {
    expect(height).toBeGreaterThan(0.09);
    expect(height).toBeLessThan(0.14);
  }
});

test('the tender rides the wave heights read back from the GPU', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?offline&cam=tender&hour=11&weather=rain&q=medium');
  await page.waitForFunction(() => (window as any).__oilrig?.tender.state.readbacks > 30, undefined, { timeout: 60_000 });
  const samples: Array<{ heave: number; heights: number[]; readbacks: number }> = [];
  for (let i = 0; i < 24; i++) {
    samples.push(await page.evaluate(() => (window as any).__oilrig.tender.state));
    await page.waitForTimeout(250);
  }
  // Fresh heights keep arriving.
  expect(samples.at(-1)!.readbacks - samples[0].readbacks).toBeGreaterThan(10);
  // The water under the hull moves, and the boat moves with it (heave follows the mean height).
  const heaves = samples.map((s) => s.heave);
  const means = samples.map((s) => s.heights.reduce((a, b) => a + b, 0) / s.heights.length);
  expect(Math.max(...means) - Math.min(...means)).toBeGreaterThan(0.05);
  expect(Math.max(...heaves) - Math.min(...heaves)).toBeGreaterThan(0.05);
  // Tracking error is judged against how much the water moved, not in fixed metres: the
  // hull has inertia, so in a big sea it trails by more in absolute terms.
  const swing = Math.max(...means) - Math.min(...means);
  const lag = heaves.map((h, i) => Math.abs(h - means[i]));
  expect(lag.reduce((a, b) => a + b, 0) / lag.length).toBeLessThan(0.2 * swing);
  // Heights stay physical for the sea state.
  for (const s of samples) for (const h of s.heights) expect(Math.abs(h)).toBeLessThan(6);
  expect(errors).toEqual([]);
});

test('a landing drone spins its rotors and kicks up spray on the deck', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?offline&cam=pad&hour=16&weather=fair&q=medium&drone=descend&droneT=18');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 20, undefined, { timeout: 60_000 });
  const s = await page.evaluate(() => {
    const o = (window as any).__oilrig;
    return { visible: o.drone.group.visible, rotor: o.drone.pose.rotor, spray: o.drone.spray.strength.value, drawn: o.drone.spray.mesh.visible, alt: o.drone.pose.altitude };
  });
  expect(s.visible).toBe(true);
  expect(s.rotor).toBeGreaterThan(0.9);
  expect(s.alt).toBeLessThan(8);
  expect(s.spray).toBeGreaterThan(0.2);
  expect(s.drawn).toBe(true);

  // Parked with its rotors stopped, there is no spray, and its quads are not drawn at all.
  await page.goto('/?offline&cam=pad&hour=16&weather=fair&q=medium&drone=landed&droneT=30');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 20, undefined, { timeout: 60_000 });
  const parked = await page.evaluate(() => {
    const o = (window as any).__oilrig;
    return { visible: o.drone.group.visible, spray: o.drone.spray.strength.value, drawn: o.drone.spray.mesh.visible };
  });
  expect(parked).toEqual({ visible: true, spray: 0, drawn: false });
  expect(errors).toEqual([]);
});

test('boarding powers the pearl cabin instruments and flying updates the panel', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    Element.prototype.requestPointerLock = () => Promise.reject(new Error('Keyboard-only playtest'));
  });
  await page.goto('/?offline&q=high&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Come aboard' }).click();
  await page.evaluate(([x, y, z]) => {
    (window as any).__oilrig.player.teleport([x, y + 0.05, z + 5.5], 0);
  }, DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');

  const panel = () => page.evaluate(() => {
    const group = (window as any).__oilrig.drone.group;
    const screen = group.getObjectByName('Panoramic flight display');
    let powered = false, highRpm = false;
    screen.material.emissiveNode.traverse((node: any) => {
      if (node.isTextureNode) {
        const ctx = node.value.image.getContext('2d') as CanvasRenderingContext2D;
        const start = ctx.getImageData(206, 125, 1, 1).data;
        const middle = ctx.getImageData(260, 125, 1, 1).data;
        powered = start[3] > 0;
        highRpm = powered && start.every((value, i) => value === middle[i]);
      }
    });
    return { powered, highRpm, seats: group.getObjectByName('Glacier blue bouclé').count };
  });
  expect(await panel()).toEqual({ seats: 4, powered: false, highRpm: false });
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  await expect.poll(panel).toEqual({ seats: 4, powered: true, highRpm: false });
  const overlay = page.locator('.oh-flight');
  await expect(overlay).toBeHidden();
  const seatedEye = () => page.evaluate(() => {
    const { camera, drone } = (window as any).__oilrig;
    return drone.group.worldToLocal(camera.position.clone()).toArray().map((v: number) => Number(v.toFixed(4)));
  });
  const [x, y, z] = DIMS.DRONE.seats[0];
  await expect.poll(seatedEye).toEqual([x, Number((y + DIMS.DRONE.seatedEye).toFixed(4)), z]);
  await page.screenshot({ path: testInfo.outputPath('pilot.png') });

  await page.keyboard.press('KeyV');
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('.oh-horizon__state')).toHaveText('PARKED');
  await expect(overlay.locator('.oh-flight__hint')).toBeVisible();
  const pilot = await page.evaluate(() => {
    const { avatars, drone } = (window as any).__oilrig;
    const root = avatars.group.children[0];
    const joint = (name: string) => drone.group.worldToLocal(root.getObjectByName('mixamorig' + name).getWorldPosition(root.position.clone()));
    const hip = joint('Hips');
    const knee = joint('LeftLeg');
    return { visible: root.visible, hip: hip.toArray(), forward: hip.z - knee.z, level: Math.abs(hip.y - knee.y) };
  });
  expect(pilot.visible).toBe(true);
  expect(pilot.hip[0]).toBeCloseTo(x, 2);
  expect(pilot.hip[1]).toBeCloseTo(y + 0.1, 2);
  expect(pilot.hip[2]).toBeCloseTo(z, 2);
  expect(pilot.forward).toBeGreaterThan(0.35);
  expect(pilot.level).toBeLessThan(0.05);
  await page.keyboard.press('KeyV');
  await expect(overlay).toBeHidden();
  expect(await page.evaluate(() => (window as any).__oilrig.avatars.group.children[0].visible)).toBe(false);
  await page.evaluate(() => { (window as any).__oilrig.controls.pitch = 0.9; });
  await page.waitForFunction(() => {
    const { camera } = (window as any).__oilrig;
    return camera.getWorldDirection(camera.position.clone()).y > 0.6;
  });
  await expect(overlay).toBeHidden();
  await page.evaluate(pitch => { (window as any).__oilrig.controls.pitch = pitch; }, DIMS.DRONE.boardingPitch);
  await page.keyboard.down('Space');
  await page.waitForFunction(() => {
    const { flight, drone } = (window as any).__oilrig;
    return !flight().grounded && drone.pose.altitude > 1;
  });
  await page.keyboard.up('Space');
  await expect.poll(panel).toEqual({ seats: 4, powered: true, highRpm: true });
  await expect(overlay).toBeHidden();
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => {
    const { camera, drone } = (window as any).__oilrig;
    return camera.position.distanceTo(drone.group.position) > 8;
  });
  await expect(overlay).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('chase.png') });
  await page.keyboard.press('KeyV');
  await expect(overlay).toBeHidden();
  expect(errors).toEqual([]);
});

test('Esc frees the cursor without pausing: the world keeps running and the menu works', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=12&name=Tester');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5, undefined, { timeout: 60_000 });
  await page.click('button:has-text("Come aboard")');
  await page.waitForTimeout(800);
  await page.evaluate(() => document.exitPointerLock());
  await expect(page.locator('.oh-rail')).toBeVisible();
  const f0 = await page.evaluate(() => (window as any).__oilrig.stats.frames);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as any).__oilrig.stats.frames)).toBeGreaterThan(f0 + 10);
  await page.click('.oh-nav__item:has-text("Time & weather")');
  await page.click('.oh-sheet button:has-text("Fog")');
  expect(await page.evaluate(() => (window as any).__oilrig.weatherMode())).toBe('fog');
  await page.keyboard.press('F3');
  await expect(page.locator('.oh-perfhud')).toBeVisible();
});

test('Leave returns to the start screen, and coming back aboard works', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=12&name=Tester');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5, undefined, { timeout: 60_000 });
  await page.click('button:has-text("Come aboard")');
  await page.waitForTimeout(800);
  await page.evaluate(() => document.exitPointerLock());
  await page.click('.oh-rail button:has-text("Leave")');
  await expect(page.locator('.oh-dialog')).toBeVisible();
  await page.click('.oh-dialog button:has-text("Leave")');
  await expect(page.locator('.oh-join')).toBeVisible();
  await expect(page.locator('.oh-join__status')).toHaveText('You left the platform.');
  expect(await page.evaluate(() => (window as any).__oilrig.ui.joined)).toBe(false);
  await page.click('button:has-text("Come aboard")');
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => (window as any).__oilrig.ui.joined)).toBe(true);
});
