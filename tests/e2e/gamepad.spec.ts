import { expect, type Page } from '@playwright/test';
import { DIMS, elevatorPanels } from '@oilrig/shared';
import { test } from './game.ts';

const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, View = 8, Menu = 9, LS = 10, RS = 11;
const Up = 12, Down = 13, Left = 14, Right = 15;

// Exercise the browser's polling path. Only the hardware readings are synthetic.
async function controller(page: Page, url = '/?offline&q=low&hour=14&weather=fair&name=Pilot') {
  await page.addInitScript(() => {
    const state = window as any;
    state.pad = {
      id: 'Test standard controller', mapping: 'standard', connected: true, index: 0,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0],
    };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [state.pad] });
    state.captureAttempts = 0;
    Element.prototype.requestPointerLock = async () => {
      state.captureAttempts++;
      throw new Error('No capture in controller tests');
    };
  });
  await page.goto(url);
  await expect(page.locator('.oh-join.is-ready')).toBeVisible({ timeout: 45_000 });
  await page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 3);
  const send = (buttons: Record<number, number> = {}, axes = [0, 0, 0, 0], frames = 3) =>
    page.evaluate(async ({ buttons, axes, frames }) => {
      const { pad, __oilrig: game } = window as any;
      pad.axes = axes;
      pad.buttons.forEach((button: GamepadButton, i: number) => {
        const value = buttons[i] ?? 0;
        Object.assign(button, { value, pressed: value > 0.5 });
      });
      const start = game.stats.frames;
      while (game.stats.frames - start < frames) await new Promise(requestAnimationFrame);
    }, { buttons, axes, frames });
  const press = async (...keys: number[]) => {
    for (const key of keys) {
      await send({ [key]: 1 });
      await send();
    }
  };
  const join = async () => {
    await expect(page.getByRole('button', { name: 'Join platform' })).toBeVisible();
    await press(A);
    await expect(page.locator('.oh-join')).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('.ag-hint')).toContainText('Menu');
    await expect(page.getByText('Drag to look')).toBeHidden();
  };
  const state = () => page.evaluate(() => {
    const { player, controls, camera, flight, drone } = (window as any).__oilrig;
    return {
      position: player.position.slice(), pitch: controls.pitch, yaw: controls.yaw, running: controls.pad.running,
      view: camera.quaternion.toArray(), heading: flight()?.yaw, seated: player.seated, grounded: flight()?.grounded,
      altitude: drone.pose.altitude, looking: controls.looking,
    };
  });
  return { send, press, join, state };
}

async function signedIn(page: Page, baseURL?: string) {
  expect(baseURL).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):/);
  // Use the in-memory test server, never the player's account.
  const stamp = Date.now().toString(36);
  const signup = await page.request.post('/auth/signup', {
    headers: { Origin: baseURL! },
    data: { username: 'pad-' + stamp, displayName: 'Pilot ' + stamp, password: 'test gamepad session' },
  });
  await expect(signup).toBeOK();
}

test('signed-in controller alone can join, pin, navigate, resume, cancel and leave', async ({ page, baseURL }, info) => {
  await signedIn(page, baseURL);
  const { send, press, join } = await controller(page, '/?q=low');
  await expect(page.locator('.oh-join__who')).toContainText('Pilot');
  await send({}, [0, 0, 0.6, 0]);
  await send();
  await expect(page.getByRole('button', { name: 'Join platform' })).toBeFocused();
  await page.screenshot({ animations: 'disabled', path: info.outputPath('join.png') });
  await join();
  await send({ [Up]: 1 });
  await expect(page.locator('.oh-aboard')).toBeVisible();
  await send();
  await expect(page.locator('.oh-aboard')).toBeHidden();

  const focus = (label: string) => expect(page.locator('button:focus')).toHaveText(label);
  await press(Menu);
  await focus('Platform map');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('tablet.png') });
  await press(A);
  const map = page.frameLocator('iframe[title="Platform map"]');
  const current = map.locator('#places a[aria-current=true]');
  await expect(current).toBeVisible();
  const initial = await current.innerText();
  await press(Down);
  expect(await current.innerText()).not.toEqual(initial);
  const level = map.locator('#levels a[aria-current=true]');
  const firstLevel = await level.innerText();
  await press(RB);
  expect(await level.innerText()).not.toEqual(firstLevel);
  await press(LB, Y);
  await expect(map.locator('#view')).toHaveText('3D view');
  await press(Y, A);
  await expect(map.locator('#detail button')).toHaveText('Unpin from HUD');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('map.png') });
  await press(B);
  await focus('Platform map');
  await send({}, [0.95, 0, 0, 0]);
  await send();
  await focus('Time & weather');
  await press(A);
  await expect(page.getByRole('slider', { name: 'Time of day' })).toBeFocused();
  await press(B, Right, A);
  await focus('Gamepad');
  await press(Down, Right, A);
  await expect(page.locator('.ag-keys')).toContainText('Steer');
  await expect(page.locator('.ag-keys')).toContainText('Hold RB');
  await page.screenshot({ animations: 'disabled', path: info.outputPath('guide.png') });
  await press(B, RB, A);
  await expect(page.locator('.ag-contact:focus')).toContainText('Everyone');
  await press(B, Right, Right, A, RB);
  await focus('Renderer');
  await press(B, Left, A, RB);
  await focus('View & sound');
  await press(Down);
  const fov = page.getByRole('slider', { name: 'Field of view' });
  await expect(fov).toBeFocused();
  await press(Right);
  await expect(fov).toHaveValue('73');
  await press(Menu);
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(page.locator('.ag-waypoint')).toBeVisible();
  await press(View);
  await expect(current).toBeVisible();
  await press(Menu);
  await expect(page.locator('.oh-menu')).toBeHidden();
  await press(Menu, Down, Left, Left, Left);
  await focus('Account');
  await press(A, RB);
  await focus('Password');
  await press(B, Right);
  await focus('Leave');
  await press(A);
  await focus('Stay');
  await send({ [X]: 1, [Y]: 1, [RT]: 1, [RS]: 1 }, [0, 0, 1, -1]);
  await send();
  await focus('Stay');
  await press(Right);
  await focus('Leave');
  await send({ [A]: 1, [B]: 1 });
  await send();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(page.locator('.ag-footer button:focus')).toHaveText('Leave');
  await press(Right, A);
  await expect(page.locator('.oh-menu')).toBeHidden();
  expect(await page.evaluate(() => (window as any).captureAttempts)).toBe(0);
  await press(Menu, Down, Left, Left, A, Right, A);
  await expect(page.locator('.oh-join__status')).toHaveText('You left the platform.');
  await expect(page.locator('.oh-join__who')).toContainText('Pilot');
});

async function approach(page: Page) {
  await page.evaluate(([x, y, z]) => {
    const game = (window as any).__oilrig;
    game.player.teleport([x, y + 0.05, z + 5.5], 0);
    game.controls.pitch = 0;
  }, DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone', undefined, { timeout: 4500 });
}

test('deck, elevator and chat isolate movement, actions and held controls', async ({ page }, info) => {
  const { send, press, join, state } = await controller(page);
  await join();
  const initial = await state();
  await send({ [LS]: 1 }, [0, -1, 0.5, -0.5]);
  await send({}, [0, -1, 0, 0], 6);
  const run = await state();
  expect(run.running).toBe(true);
  expect(run.yaw).toBeLessThan(initial.yaw);
  expect(run.pitch).toBeGreaterThan(initial.pitch);
  expect(run.position).not.toEqual(initial.position);
  await send();
  expect((await state()).running).toBe(false);
  await send({ [LB]: 1 }, [0, -1, 0, 0]);
  expect((await state()).running).toBe(true);
  await send({ [A]: 1 }, undefined, 6);
  expect((await state()).position[1]).toBeGreaterThan(initial.position[1] + 0.05);
  await send();

  await page.evaluate(([x, y, z]) => {
    const g = (window as any).__oilrig;
    g.player.teleport([x - 0.3, y - 1.05, z - 1.3], Math.PI);
    g.controls.pitch = -0.25;
  }, elevatorPanels()[0].position);
  await expect(page.locator('.oh-prompt')).toHaveText('XCall the elevator');
  await press(Menu, X, B);
  expect(await page.evaluate(() => (window as any).__oilrig.liftState().to)).toBe(1);
  await press(X);
  await expect.poll(() => page.evaluate(() => (window as any).__oilrig.liftState().to)).toBe(0);
  await approach(page);
  await expect(page.locator('.oh-prompt')).toHaveText('XFly the drone');
  await page.screenshot({ path: info.outputPath('board.png') });
  await page.keyboard.press('Tab');
  await expect(page.locator('.oh-prompt')).toHaveText('EFly the drone');
  await send();
  const baseline = await state();
  const held = { [X]: 1, [Y]: 1, [RT]: 1, [RS]: 1 };
  const axes = [0, -0.85, 0.9, 0.9];
  const expectStill = async () => {
    const after = await state();
    expect(after.seated).toBe(false);
    expect(after.yaw).toBe(baseline.yaw);
    expect(after.pitch).toBe(baseline.pitch);
    for (const axis of [0, 1, 2]) expect(after.position[axis]).toBeCloseTo(baseline.position[axis], 2);
  };
  await send(held, axes, 10);
  await expectStill();
  await send({ ...held, [Menu]: 1 }, axes);
  await send({ ...held, [A]: 1 }, axes, 10);
  await expectStill();
  await send();
  await page.keyboard.press('t');
  const chat = page.getByRole('textbox', { name: 'Chat message' });
  await chat.fill('wasd');
  await send({ ...held, [A]: 1, [LB]: 1 }, axes, 10);
  await expect(chat).toHaveValue('wasd');
  await expectStill();
  await press(B);
  await expect(chat).toBeHidden();
  await expectStill();
  await press(View);
  await expect(page.frameLocator('iframe').locator('#detail button')).toBeVisible();
  await send(held, axes, 8);
  await expectStill();
  await press(Menu);
  await expectStill();
  await send({ [RB]: 1 }, [0, 0, 0.6, 0]);
  expect((await state()).yaw).toBeLessThan(baseline.yaw);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const lost = await state();
  await send({ [X]: 1 }, axes);
  expect((await state()).yaw).toEqual(lost.yaw);
  expect((await state()).seated).toBe(false);
  await send();
  await page.mouse.click(400, 350);
  await expect(page.locator('.ag-hint')).toContainText('Tab');
  await press(Up);
  await expect(page.locator('.ag-hint')).toContainText('Menu');
  await press(View);
  await expect(page.frameLocator('iframe').locator('#places a[aria-current=true]')).toBeFocused();
  const attempts = () => page.evaluate(() => (window as any).captureAttempts);
  const before = await attempts();
  await page.keyboard.press('Tab');
  await expect(page.locator('.oh-menu')).toBeVisible();
  expect(await attempts()).toBe(before);
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.oh-menu')).toBeHidden();
  expect(await attempts()).toBe(before + 1);
  await expect(page.locator('.ag-hint')).toContainText('Tab');

  // Disconnect then reconnect with X held at a boarding prompt.
  await approach(page);
  await page.evaluate(() => { (window as any).pad.connected = false; });
  await send({ [X]: 1 });
  await page.evaluate(() => { (window as any).pad.connected = true; });
  await send({ [X]: 1 });
  expect((await state()).seated).toBe(false);
  await send();
  await press(X);
  expect((await state()).seated).toBe(true);
});

test('Manta steering, RB-only camera, vertical controls and Fly home', async ({ page }, info) => {
  const { send, press, join, state } = await controller(page);
  await join();
  await approach(page);
  await press(X);
  expect((await state()).grounded).toBe(true);
  await expect(page.locator('.oh-chat__log')).toContainText('RT or A');
  await press(X);
  expect((await state()).seated).toBe(false);
  await approach(page);
  await press(X);
  const seated = await state();
  await send({}, [0, 0, 0, 1], 8);
  expect((await state()).view).toEqual(seated.view);
  await send({ [RB]: 1 }, [0, 0, -0.9, 0.75], 10);
  const free = await state();
  expect(free.looking).toBe(true);
  expect(free.yaw).toBe(seated.yaw);
  expect(free.pitch).toBe(seated.pitch);
  expect(free.view).not.toEqual(seated.view);
  await send({}, undefined, 50);
  await expect.poll(async () => (await state()).view).toEqual(seated.view);
  await press(Menu);
  const held = { [RT]: 1, [RS]: 1, [Y]: 1, [X]: 1 };
  await send(held, [0, -1, 1, 1], 10);
  await send({ ...held, [Menu]: 1 }, [0, -1, 1, 1]);
  await send({ [RT]: 1 }, undefined, 12);
  const resumed = await state();
  expect(resumed.grounded).toBe(true);
  expect(resumed.yaw).toBe(seated.yaw);
  expect(resumed.pitch).toBe(seated.pitch);
  expect(resumed.view).toEqual(seated.view);
  expect(await page.evaluate(() => (window as any).__oilrig.flight().spooling)).toBe(false);
  await send();
  await send({ [RT]: 1 });
  await page.waitForFunction(() => (window as any).__oilrig.drone.pose.altitude > 6, undefined, { timeout: 10_000 });
  await press(RS);
  const hud = page.locator('.oh-flight__hint');
  await expect(hud).toContainText('steer');
  await expect(hud).toContainText('RB');
  await page.screenshot({ path: info.outputPath('manta.png') });
  await send({}, [0, 0, 0.9, 0.7], 12);
  const turned = await state();
  expect(turned.yaw).toBeLessThan(seated.yaw);
  expect(turned.pitch).toBe(seated.pitch);
  expect(turned.heading).toBeLessThan(seated.heading);
  await send({ [RB]: 1 }, [0, 0, 1, 1], 12);
  expect((await state()).yaw).toBe(turned.yaw);
  await send({}, [0, 0, 1, 0], 1);
  expect((await state()).yaw).toBeLessThan(turned.yaw);
  await send();
  const climb = () => page.evaluate(() => (window as any).__oilrig.flight().velocity.y);
  for (const [button, sign] of [[LT, -1], [A, 1], [B, -1], [RT, 1]]) {
    await send({ [button]: 1 });
    await expect.poll(async () => sign * await climb()).toBeGreaterThan(0.1);
  }
  await send();
  await press(X);
  expect((await state()).seated).toBe(true);
  await press(Y);
  const auto = page.locator('.oh-autopilot');
  await expect(auto).toBeVisible();
  const home = await state();
  await send({ [RT]: 0.06 }, [0, 0, 1, -1], 7);
  await send({ [LT]: 0.2 }, undefined, 4);
  await expect(auto).toBeVisible();
  expect((await state()).yaw).toBe(home.yaw);
  expect((await state()).pitch).toBe(home.pitch);
  await press(Menu);
  await send({ [Y]: 1, [LT]: 1, [RS]: 1 }, [0.9, 0, 1, 0.6], 8);
  await press(Menu);
  await expect(auto).toBeVisible();
  await send({ [RT]: 0.22 });
  await expect(auto).toBeHidden();
  await send();
  await press(Y);
  await expect(auto).toBeVisible();
  await press(Y);
  await expect(auto).toBeHidden();
  await press(Y);
  await expect(auto).toBeVisible();
  await send({}, [0.8, 0, 0, 0]);
  await expect(auto).toBeHidden();
});

test('passenger camera requires RB and cannot steer or lift off', async ({ page, baseURL }) => {
  await signedIn(page, baseURL);
  // Present a passenger assignment on the test socket without opening a second game client.
  await page.routeWebSocket('**/ws', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((data) => {
      const message = JSON.parse(String(data));
      if (message.type === 'welcome') message.crew[1] = message.you.id;
      socket.send(JSON.stringify(message));
    });
  });
  const { join, state, send, press } = await controller(page, '/?q=low');
  await join();
  await expect(page.locator('.oh-chat__log')).toContainText('Hold RB');
  const start = await state();
  expect(start.seated).toBe(true);
  expect(start.heading).toBeUndefined();
  await send({ [RT]: 1, [Y]: 1 }, [0, 1, 1, 1], 8);
  expect((await state()).view).toEqual(start.view);
  await send({ [RB]: 1 }, [0, 0, 0.7, 0.5], 8);
  expect((await state()).view).not.toEqual(start.view);
  await send();
  await expect.poll(async () => (await state()).view).toEqual(start.view);
  await press(RS);
  await expect(page.locator('.oh-flight__hint')).toContainText('free look');
  await expect(page.locator('.oh-flight__hint')).not.toContainText('lift off');
});

test.describe('changing devices', () => {
  test.use({ hasTouch: true });
  test('touch controls return when switching away from controller input', async ({ page }) => {
    const { join, send, press } = await controller(page, '/?offline&touch&q=low');
    await join();
    await expect(page.locator('.oh-touch')).toBeHidden();
    await page.touchscreen.tap(520, 250);
    await expect(page.locator('.oh-touch')).toBeVisible();
    await send({}, [0, 0, 0.5, 0]);
    await send();
    await expect(page.locator('.oh-touch')).toBeHidden();
    await press(Menu, B);
    await expect(page.locator('.oh-touch')).toBeHidden();
    await page.touchscreen.tap(520, 250);
    await expect(page.locator('.oh-touch')).toBeVisible();
  });
});
