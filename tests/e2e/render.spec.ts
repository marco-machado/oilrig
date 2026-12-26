import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { setPointerLocked, test } from './game.ts';
import { DIMS, NET, PLAYER } from '@oilrig/shared';

// Loads the world offline from a fixed camera at each quality preset and checks that it
// actually renders: WebGPU initialises, frames advance, nothing errors, and frame time
// stays within a (deliberately generous, headless) budget.

const PRESETS = ['low', 'medium', 'high', 'ultra'] as const;

test('renders transparent materials with temporal anti-aliasing on a compatibility device', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    // Three requests a compatibility adapter. Omit its optional core feature so even a
    // core-capable machine validates the pipelines on a real compatibility device.
    const requestDevice = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = function (descriptor = {}) {
      const requiredFeatures = Array.from(descriptor.requiredFeatures ?? []).filter(feature => feature !== 'core-features-and-limits');
      return requestDevice.call(this, { ...descriptor, requiredFeatures });
    };
    const copy = GPUCommandEncoder.prototype.copyTextureToTexture;
    (window as any).traaResolves = 0;
    GPUCommandEncoder.prototype.copyTextureToTexture = function (source, destination, size) {
      Reflect.apply(copy, this, [source, destination, size]);
      if (source.texture.label === 'TRAANode.resolve' && destination.texture.label === 'TRAANode.history') {
        (window as any).traaResolves++;
      }
    };
  });
  await page.goto('/?offline&q=low&cam=living&hour=12&weather=fair');
  await page.waitForFunction(() => (window as any).traaResolves >= 3 && (window as any).__oilrig?.tender.state.readbacks >= 2,
    undefined, { timeout: 90_000 });
  expect(await page.evaluate(() => (window as any).__oilrig.renderer.backend.compatibilityMode)).toBe(true);
  expect(errors).toEqual([]);
});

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
  const bodies = await page.evaluate(async delay => {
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
    // Move the runner through the blend. The run clip originally placed the hips a metre ahead.
    const runner = avatars.avatars.get('second');
    const t = Date.now() + 100;
    const p = runner.root.position.toArray();
    p[2] -= 0.6;
    avatars.snapshot(t, [{ id: 'second', p, yaw: 0, pitch: 0.5, speed: 6, grounded: true }]);
    avatars.update(t + delay, 0.1);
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
  }, NET.interpolationDelayMs);
  expect(bodies).toEqual({ seen: true, shared: true, independent: true, centered: true, shirts: ['317ba1', 'd98c36'] });
  expect(errors).toEqual([]);
});

test('remote footsteps stop when extrapolation ends and resume with new movement', async ({ page }) => {
  await page.goto('/?offline&cam=deck&hour=11&weather=fair&q=low');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5);
  const result = await page.evaluate(delay => {
    const { avatars } = (window as any).__oilrig;
    const id = 'walker';
    avatars.add({ id, name: id, color: '#317ba1', kind: 'human' });
    const walker = avatars.avatars.get(id);
    const send = (t: number, x: number) => avatars.snapshot(t, [{ id, p: [x, 0, 0], yaw: 0, pitch: 0, speed: 1.7, grounded: true }]);
    send(0, 0);
    send(50, 0.085);
    for (let i = 0; i <= 12; i++) avatars.update(delay + i * 1000 / 60, 1 / 60);
    const phase = walker.gait.phase;
    const turn = walker.gait.strideYaw;
    for (let i = 13; i <= 60; i++) avatars.update(delay + i * 1000 / 60, 1 / 60);
    const held = walker.gait.phase === phase && walker.gait.motion === 'idle';
    send(1050, 0.425);
    avatars.update(delay + 1050, 0.05);
    return { phase, turn, held, resumed: walker.gait.motion === 'walk' };
  }, NET.interpolationDelayMs);
  expect(result.phase).toBeCloseTo(1);
  expect(result.turn).toBeLessThan(-1.4);
  expect(result.held).toBe(true);
  expect(result.resumed).toBe(true);
});

test('walking keeps the planted foot on the deck in each direction', async ({ page }) => {
  await page.goto('/?offline&cam=deck&hour=11&weather=fair&q=low');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5);
  const results = await page.evaluate(() => {
    const { avatars, controls, player } = (window as any).__oilrig;
    const { gait, feet } = player;
    return [[1, 0], [-1, 0], [0, -1], [0, 1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([forward, right]) => {
      player.teleport([15, 20.05, -6], 0);
      let drift = 0, contacts = 0, start = -1;
      const plant = feet.clone();
      const input = { forward: 0, right: 0, yaw: 0, run: false, jump: false };
      controls.sample = () => input;
      for (let i = -60; i < 150; i++) {
        if (i === 0) Object.assign(input, { forward, right });
        const previous = Math.floor(gait.phase);
        player.update(1 / 60);
        avatars.showSelf('#317ba1', { p: feet.toArray(), yaw: 0, pitch: 0, gait }, 1 / 60);
        if (i < 30) continue;
        const step = Math.floor(gait.phase);
        const foot = avatars.group.children[0].getObjectByName(step % 2 ? 'mixamorigLeftFoot' : 'mixamorigRightFoot');
        if (step !== previous) {
          start = i;
          foot.getWorldPosition(plant);
        } else if (i === start + 6) {
          // The supporting ankle should stay nearly still for the first 100 ms.
          const now = foot.getWorldPosition(feet.clone());
          drift = Math.max(drift, Math.hypot(now.x - plant.x, now.z - plant.z));
          contacts++;
        }
      }
      return { forward, right, drift, contacts };
    });
  });
  for (const r of results) {
    expect(r.contacts, JSON.stringify(r)).toBeGreaterThanOrEqual(4);
    expect(r.drift, JSON.stringify(r)).toBeLessThan(0.055);
  }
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

test('a sliding door is heard to stop as it stops', async ({ page }) => {
  await page.addInitScript(() => {
    // Every sample the game starts: when, from where in its file and how fast, and when it is cut short.
    const played: Array<{ seconds: number; at: number; offset: number; rate: number; cut: number }> = ((window as any).__played = []);
    const notes = new WeakMap<AudioBufferSourceNode, (typeof played)[number]>();
    const { start, stop } = AudioBufferSourceNode.prototype;
    const due = (node: AudioBufferSourceNode, when: number) => performance.now() + Math.max(0, when - node.context.currentTime) * 1000;
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, ...rest: [number?]) {
      const note = { seconds: this.buffer?.duration ?? 0, at: due(this, when), offset, rate: this.playbackRate.value, cut: Infinity };
      played.push(note);
      notes.set(this, note);
      start.call(this, when, offset, ...rest);
    };
    AudioBufferSourceNode.prototype.stop = function (when = 0) {
      const note = notes.get(this);
      if (note) note.cut = due(this, when);
      stop.call(this, when);
    };
  });
  await page.goto('/?offline&q=low&hour=12&weather=fair&name=Tester');
  await page.getByRole('button', { name: 'Join platform' }).click();
  const sample = [...readFileSync('packages/models/world/bridge/audio/door-slide.mp3')];
  const slides = await page.evaluate(async (sample) => {
    const { doors, layout, player, sound } = (window as any).__oilrig;
    const played: Array<{ seconds: number; at: number; offset: number; rate: number; cut: number }> = (window as any).__played;
    await sound.ready();
    const door = layout.doors[0];
    const panel = doors.group.getObjectByName('panel');
    const away = [...player.position];
    const near = [door.center[0] - door.outward[0] * 1.5, door.center[1] - door.size[1] / 2 + 0.05, door.center[2] - door.outward[1] * 1.5];

    // The moment in the door's sound that is heard as its stop: the thud, where the file first
    // comes within 3 dB of its loudest.
    const file = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(Uint8Array.from(sample).buffer);
    const x = file.getChannelData(0);
    const span = Math.round(file.sampleRate * 0.005);
    const energy: number[] = [];
    for (let i = 0; i + span <= x.length; i += span) energy.push(x.subarray(i, i + span).reduce((e, v) => e + v * v, 0));
    const thud = (energy.findIndex((e) => e > Math.max(...energy) / 2) * span) / file.sampleRate;

    /**
     * Does `go` and follows the panel from the frame before it moves to the frame it comes to
     * rest, walking back to the door `turn` ms into the slide when asked. Returns each thud
     * heard from that slide's sounds, in ms after the panel came to rest.
     */
    const slide = async (go: () => void, turn = Infinity) => {
      const where = () => panel.position.toArray().join();
      go();
      let last = where();
      let lastAt = performance.now();
      let began = 0;
      let rested = 0;
      for (let still = 0; still < 5; ) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = performance.now();
        if (where() !== last) {
          began ||= lastAt;
          rested = now;
          still = 0;
        } else if (began) still++;
        if (began && now - began > turn) {
          player.teleport(near);
          turn = Infinity;
        }
        last = where();
        lastAt = now;
      }
      return played
        .filter((s) => Math.abs(s.seconds - file.duration) < 0.01 && s.at > began - 50 && s.at < rested)
        .map((s) => ({ at: s.at + ((thud - s.offset) / s.rate) * 1000, cut: s.cut }))
        .filter((t) => t.at < t.cut)
        .map((t) => Math.round(t.at - rested));
    };

    const open = await slide(() => player.teleport(near));
    const shut = await slide(() => player.teleport(away));
    await slide(() => player.teleport(near));
    const turnedBack = await slide(() => player.teleport(away), 250);
    return { open, shut, turnedBack };
  }, sample);
  // One thud a slide, within the 80 ms inside which a sound and what makes it are taken for one event.
  for (const [slide, thuds] of Object.entries(slides)) {
    expect(thuds, slide).toHaveLength(1);
    expect(Math.abs(thuds[0]), `${slide}: thud ${thuds[0]} ms after the door stopped`).toBeLessThan(80);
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
  // On a dry deck it is a fifth of what it is on a wet one: a thin haze.
  expect(s.spray).toBeGreaterThan(0.1);
  expect(s.spray).toBeLessThanOrEqual(0.2);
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

test('boarding powers the Manta\'s flight display and flying updates it', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?offline&q=high&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Join platform' }).click();
  await setPointerLocked(page, true);
  // Beside the parked drone (its nose is to the west), a step clear of its fans.
  await page.evaluate(([x, y, z]) => {
    (window as any).__oilrig.player.teleport([x, y + 0.05, z + 5.5], 0);
  }, DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');

  const seats = DIMS.DRONE.seats.length;
  const panel = () => page.evaluate(() => {
    const group = (window as any).__oilrig.drone.group;
    const screen = group.getObjectByName('Pilot flight display');
    let powered = false, highRpm = false;
    screen.material.emissiveNode.traverse((node: any) => {
      if (node.isTextureNode) {
        // The rotor-speed bar under the mode: its first pixels are lit whenever the panel
        // has power, and its last only near hover speed.
        const ctx = node.value.image.getContext('2d') as CanvasRenderingContext2D;
        const start = ctx.getImageData(218, 83, 1, 1).data;
        const end = ctx.getImageData(290, 83, 1, 1).data;
        powered = start[3] > 0;
        highRpm = powered && start.every((value, i) => value === end[i]);
      }
    });
    return { powered, highRpm, seats: group.getObjectByName('Manta cabin').children.filter((o: any) => o.name.endsWith(' seat')).length };
  });
  expect(await panel()).toEqual({ seats, powered: false, highRpm: false });
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  await expect.poll(panel).toEqual({ seats, powered: true, highRpm: false });
  const overlay = page.locator('.oh-flight');
  await expect(overlay).toBeHidden();
  const seatedEye = () => page.evaluate(() => {
    const { camera, drone } = (window as any).__oilrig;
    return drone.group.worldToLocal(camera.position.clone()).toArray().map((v: number) => Number(v.toFixed(4)));
  });
  const [x, y, z] = DIMS.DRONE.seats[0];
  await expect.poll(seatedEye).toEqual([x, Number((y + DIMS.DRONE.seatedEye).toFixed(4)), z]);
  await expect(page.locator('.oh-menu')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('pilot.png') });

  // The display is right ahead of the pilot, so all of it is in view even on a portrait
  // screen. Looking up from it over the nose, the readings come as an overlay instead. That
  // fallback and the chase HUD must both keep every reading on screen, the heading included.
  const readingsFit = () => overlay.locator('.oh-gauge__value').evaluateAll(values =>
    values.length === 5 && values.every(value => {
      const rect = value.getBoundingClientRect();
      return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
    }));
  const inView = () => page.evaluate(() => {
    const { camera, drone } = (window as any).__oilrig;
    return drone.manta.displayFits(camera);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(inView).toBe(true);
  await expect(overlay).toBeHidden();
  await page.evaluate(() => { (window as any).__oilrig.controls.pitch = 0.3; });
  await expect.poll(inView).toBe(false);
  await expect(overlay).toHaveClass(/oh-flight--summary/);
  await expect.poll(readingsFit).toBe(true);
  await expect(overlay.locator('.oh-flight__hint')).toBeHidden();
  await page.evaluate(pitch => { (window as any).__oilrig.controls.pitch = pitch; }, DIMS.DRONE.boardingPitch);
  await page.keyboard.press('KeyV');
  await expect(overlay).not.toHaveClass(/oh-flight--summary/);
  await expect.poll(readingsFit).toBe(true);
  await expect.poll(() => page.evaluate(({ fans, fanRim }) => {
    const { camera, drone } = (window as any).__oilrig;
    let edge = 0;
    for (const side of [-1, 1]) for (const f of fans) {
      const rim = camera.position.clone().set(side * (f.x + f.radius + fanRim.width + 0.03), f.y, f.z);
      edge = Math.max(edge, Math.abs(drone.group.localToWorld(rim).project(camera).x));
    }
    return edge;
  }, DIMS.DRONE)).toBeLessThan(1);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(readingsFit).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const { camera, drone } = (window as any).__oilrig;
    const skid = drone.group.localToWorld(camera.position.clone().set(0.9, 0, 2.02)).project(camera);
    return document.querySelector('.oh-gauges')!.getBoundingClientRect().top - (1 - skid.y) * innerHeight / 2;
  })).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1280, height: 720 });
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
  await expect.poll(panel).toEqual({ seats, powered: true, highRpm: true });
  await expect(overlay).toBeHidden();
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => {
    const { camera, drone } = (window as any).__oilrig;
    return camera.position.distanceTo(drone.group.position) > 8;
  });
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('.oh-rotor__track i')).toHaveCount(4);
  await expect(overlay.locator('.oh-rotor__label')).toHaveText(/^1[4-8]\d{2} RPM$/);
  await page.screenshot({ path: testInfo.outputPath('chase.png') });
  await page.keyboard.press('KeyV');
  await expect(overlay).toBeHidden();
  expect(errors).toEqual([]);
});

test('showing the local figure after a hidden turn immediately faces the current view', async ({ page }) => {
  await page.goto('/?offline&cam=deck&q=low');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5);
  const offsets = await page.evaluate(() => {
    const { player, avatars } = (window as any).__oilrig;
    const pose = { p: [15, 20.05, -3], yaw: 0, pitch: 0, gait: player.gait };
    const show = () => {
      avatars.showSelf('#317ba1', pose, 1 / 60);
      const root = avatars.self.root;
      return ['LeftFoot', 'RightFoot'].map(side => {
        const ankle = root.getObjectByName('mixamorig' + side);
        return root.worldToLocal(ankle.getWorldPosition(root.position.clone()));
      });
    };
    const before = show();
    avatars.showSelf('#317ba1', null);
    pose.yaw = 2 * Math.PI / 3;
    return show().map((ankle, i) => ankle.distanceTo(before[i]));
  });
  for (const offset of offsets) expect(offset).toBeLessThan(0.005);
});

test('airborne poses, turning feet and backward sprint contacts follow the motor', async ({ page }) => {
  await page.goto('/?offline&cam=deck&q=low');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5);
  const result = await page.evaluate(delay => {
    const { player, avatars, controls } = (window as any).__oilrig;
    const { gait, feet } = player;
    const dt = 1 / 60;
    const events: boolean[] = [];
    let landings = 0;
    player.events = {
      onLand: () => landings++,
      onFootstep: (_: string, run: boolean, left: boolean) => {
        if (run) events.push(left);
      },
    };
    const tick = () => {
      player.update(dt);
      avatars.showSelf('#317ba1', { p: feet.toArray(), yaw: controls.yaw, pitch: 0, gait }, dt);
    };
    const joint = (name: string, body = avatars.self) => body.root.getObjectByName('mixamorig' + name).getWorldPosition(feet.clone());
    // As on coming aboard: the keys work only in play.
    controls.enabled = true;
    controls.resume();
    player.teleport([15, 20.05, -3], 0);
    for (let i = 0; i < 60; i++) tick();
    const idle = joint('Hips').y - feet.y;
    const space = (repeat: boolean) => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat }));
    space(false);
    let rise = 0, crouch = 0, remoteRise = 0;
    const id = 'jumper';
    avatars.add({ id, name: id, color: '#317ba1' });
    const remote = avatars.avatars.get(id);
    for (let i = 0; i < 120; i++) {
      if (i > 20 && i % 3 === 0) space(true);
      tick();
      if (i % 3 === 0) {
        avatars.snapshot(i * 1000 / 60, [{ id, p: feet.toArray(), yaw: 0, pitch: 0, speed: 0, grounded: player.motor.state.grounded }]);
      }
      avatars.update(delay + i * 1000 / 60, dt);
      rise = Math.max(rise, joint('LeftFoot').y - feet.y);
      remoteRise = Math.max(remoteRise, joint('LeftFoot', remote).y - remote.root.position.y);
      if (player.motor.state.grounded) crouch = Math.max(crouch, idle - (joint('Hips').y - feet.y));
    }
    document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
    let bothSliding = 0, highest = 0;
    for (let i = 0; i < 65; i++) {
      const left = joint('LeftFoot'), right = joint('RightFoot');
      controls.yaw = Math.min(1, i / 15) * Math.PI;
      tick();
      const l = joint('LeftFoot'), r = joint('RightFoot');
      highest = Math.max(highest, l.y - feet.y, r.y - feet.y);
      bothSliding = Math.max(bothSliding, Math.min(left.distanceTo(l), right.distanceTo(r)));
    }
    player.teleport([-24.5, 16.05, -13], 0);
    for (let i = 0; i < 50; i++) tick();
    controls.sample = () => ({ forward: -1, right: 0, run: true, jump: false, yaw: 0 });
    const heights: number[] = [];
    for (let i = 0; i < 155; i++) {
      const previous = events.length;
      tick();
      if (events.length > previous && i > 24) heights.push(joint(events.at(-1) ? 'LeftFoot' : 'RightFoot').y - feet.y);
    }
    // Simulate a respawn while falling, then let the motor settle on the deck.
    player.teleport([63, 12, 0]);
    for (let i = 0; i < 30; i++) tick();
    player.teleport([15, 20.05, -3]);
    player.update(1 / 240);
    const respawnGrounded = player.motor.state.grounded && gait.airTime === 0;
    for (let i = 0; i < 30; i++) tick();
    player.teleport([15, 22, -3]);
    for (let i = 0; i < 50; i++) tick();
    return { respawnGrounded, landed: player.motor.state.grounded, landings, rise, remoteRise, crouch, bothSliding, highest, heights };
  }, NET.interpolationDelayMs);
  expect(result.respawnGrounded).toBe(true);
  expect(result.landed).toBe(true);
  expect(result.landings).toBe(1);
  expect(result.rise).toBeGreaterThan(0.25);
  expect(result.remoteRise).toBeGreaterThan(0.25);
  expect(result.crouch).toBeGreaterThan(0.07);
  expect(result.highest).toBeGreaterThan(0.17);
  expect(result.bothSliding).toBeLessThan(0.012);
  expect(result.heights.length).toBeGreaterThanOrEqual(7);
  for (const y of result.heights) {
    expect(y).toBeGreaterThan(0.09);
    expect(y).toBeLessThan(0.15);
  }
});

test('the first frame after exiting the drone uses the exit position and on-foot camera', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Join platform' }).click();
  await setPointerLocked(page, true);
  await page.evaluate(([x, y, z]) => {
    const { player, controls } = (window as any).__oilrig;
    player.teleport([x, y + 0.05, z + 5.5], 0);
    controls.pitch = -0.18;
  }, DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => (window as any).__oilrig.avatars.self?.root.visible);
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  const exit = await page.evaluate(async () => {
    const { player, avatars, camera } = (window as any).__oilrig;
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
    while (player.seated) await new Promise(resolve => requestAnimationFrame(resolve));
    const root = avatars.self.root;
    return { visible: root.visible, grounded: player.motor.state.grounded, error: root.position.distanceTo(player.feet), distance: camera.position.distanceTo(player.feet) };
  });
  expect(exit.visible).toBe(true);
  expect(exit.grounded).toBe(true);
  expect(exit.error).toBeLessThan(0.001);
  expect(exit.distance).toBeLessThan(5);
});

test('both walking and sprinting plant the supporting shoe on the visible stair treads', async ({ page }) => {
  await page.goto('/?offline&cam=deck&q=low');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5);
  const results = await page.evaluate(() => {
    const { player, avatars, controls, sw } = (window as any).__oilrig;
    const { feet, gait } = player;
    const stair = sw.stairs.find((s: any) => s.bottom[1] === 16 && s.ux > 0);
    const results = [];
    for (const up of [true, false]) for (const run of [true, false]) {
      const yaw = up ? -Math.PI / 2 : Math.PI / 2;
      player.teleport(up ? [-4.35, 16.05, -18.3] : [3.7, 20.05, -18.3], yaw);
      let contacts = 0, error = 0, minimumToe = Infinity;
      let cue = '';
      player.events = { onFootstep: (_: string, __: boolean, left: boolean) => { cue = left ? 'Left' : 'Right'; } };
      for (let i = -30; i < 650; i++) {
        controls.sample = () => ({ forward: i >= 0 ? 1 : 0, right: 0, run, jump: false, yaw });
        cue = '';
        player.update(1 / 60);
        avatars.showSelf('#317ba1', { p: feet.toArray(), yaw, pitch: 0, gait }, 1 / 60);
        if (up ? feet.x > 2.5 : feet.x < -3.5) break;
        if (feet.x < -2.9 || feet.x > 1.9) continue;
        const clearance = (name: string) => {
          const p = avatars.self.root.getObjectByName('mixamorig' + name).getWorldPosition(feet.clone());
          const level = Math.ceil((p.x - stair.bottom[0]) / stair.going);
          return p.y - stair.bottom[1] - Math.min(stair.risers, level) * stair.rise;
        };
        minimumToe = Math.min(minimumToe, clearance('LeftToeBase'), clearance('RightToeBase'));
        if (cue) {
          contacts++;
          error = Math.max(error, Math.abs(clearance(cue + 'Foot') - 0.113));
        }
      }
      results.push({ up, run, contacts, minimumToe, error });
    }
    return results;
  });
  for (const result of results) {
    expect(result.contacts, JSON.stringify(result)).toBeGreaterThanOrEqual(result.run ? 8 : 16);
    expect(result.minimumToe, JSON.stringify(result)).toBeGreaterThan(0.015);
    expect(result.error, JSON.stringify(result)).toBeLessThan(0.02);
  }
});

test('Esc frees the cursor without pausing: the world keeps running and the menu works', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=12&name=Tester');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5, undefined, { timeout: 60_000 });
  await page.click('button:has-text("Join platform")');
  await setPointerLocked(page, true);
  await expect(page.locator('.oh-compass')).toBeVisible();
  await setPointerLocked(page, false);
  await expect(page.locator('.oh-menu')).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('region', { name: 'Tablet pages' })).toBeVisible();
  const f0 = await page.evaluate(() => (window as any).__oilrig.stats.frames);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => (window as any).__oilrig.stats.frames)).toBeGreaterThan(f0 + 10);
  await page.click('.oh-nav__item:has-text("Time & weather")');
  await page.click('.oh-sheet button:has-text("Fog")');
  expect(await page.evaluate(() => (window as any).__oilrig.weatherMode())).toBe('fog');
  // The readout is part of the HUD, which the open tablet covers.
  await page.keyboard.press('F3');
  await expect(page.locator('.oh-perfhud')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(page.locator('.oh-perfhud')).toBeVisible();
});

test('Leave returns to the start screen, and coming back aboard works', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=12&name=Tester');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5, undefined, { timeout: 60_000 });
  await page.click('button:has-text("Join platform")');
  await page.keyboard.press('Tab');
  await page.click('.ag-footer button:has-text("Leave")');
  await expect(page.locator('.oh-dialog')).toBeVisible();
  await page.click('.oh-dialog button:has-text("Leave")');
  await expect(page.locator('.oh-join')).toBeVisible();
  await expect(page.locator('.oh-join__status')).toHaveText('You left the platform.');
  expect(await page.evaluate(() => (window as any).__oilrig.ui.joined)).toBe(false);
  await page.click('button:has-text("Join platform")');
  await expect.poll(() => page.evaluate(() => (window as any).__oilrig.ui.joined)).toBe(true);
});

test('the platform is heard only while aboard: leaving silences it, coming back brings it back', async ({ page }) => {
  await page.addInitScript(() => {
    // Whatever is sent to the speakers also goes to a meter.
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) connect.call(this, ((window as any).__meter ??= this.context.createAnalyser()));
      return connect.apply(this, args);
    } as typeof AudioNode.prototype.connect;
  });
  /** The loudest the output gets (RMS) over half a second. */
  const heard = () => page.evaluate(async () => {
    const meter: AnalyserNode = (window as any).__meter;
    const x = new Float32Array(meter.fftSize);
    let peak = 0;
    for (let i = 0; i < 10; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      meter.getFloatTimeDomainData(x);
      peak = Math.max(peak, Math.sqrt(x.reduce((e, v) => e + v * v, 0) / x.length));
    }
    return peak;
  });
  await page.goto('/?offline&q=low&hour=12&weather=storm&name=Tester');
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5, undefined, { timeout: 60_000 });
  await page.click('button:has-text("Join platform")');
  await expect.poll(heard).toBeGreaterThan(0.01);
  await page.keyboard.press('Tab');
  await page.click('.ag-footer button:has-text("Leave")');
  await page.click('.oh-dialog button:has-text("Leave")');
  await expect(page.locator('.oh-join')).toBeVisible();
  await expect.poll(heard).toBeLessThan(0.0005);
  await page.click('button:has-text("Join platform")');
  await expect.poll(heard).toBeGreaterThan(0.01);
});
