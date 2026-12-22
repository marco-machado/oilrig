import { type Page, expect, test } from '@playwright/test';
import { DIMS } from '@oilrig/shared';

// Plays the game as a phone held sideways does: the on-screen stick, look drags and buttons,
// on foot and in the drone, with real touches on the real world. A touch screen takes no
// pointer lock, so unlike the other specs that come aboard this one leaves the machine's
// mouse pointer alone.

test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

type Point = [id: number, x: number, y: number];

/** The fingers on the screen: each call says which are down now and where, and waits for the frame that sees them. */
async function fingers(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
  let down = new Map<number, Point>();
  return async (...points: Point[]) => {
    const lifted = [...down.values()].filter(([id]) => !points.some((p) => p[0] === id));
    // A touchEnd names the fingers that lift: none of them means all.
    if (lifted.length) await send('touchEnd', points.length ? lifted : []);
    if (points.length) await send(points.some(([id]) => !down.has(id)) ? 'touchStart' : 'touchMove', points);
    down = new Map(points.map((p) => [p[0], p]));
    // Touch moves reach the page with its next frame.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  };
}

async function centre(page: Page, selector: string): Promise<[number, number]> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} is not on the screen`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Which of the on-screen buttons are shown. */
const buttons = (page: Page) =>
  page.evaluate(() =>
    ['jump', 'use', 'descend', 'home', 'look', 'view', 'chat', 'menu'].filter((name) => {
      const b = document.querySelector<HTMLElement>(`.oh-touch__btn--${name}`);
      return !!b && b.getClientRects().length > 0;
    }),
  );

/** Whether the Use button is lit: there is something to use. */
const useLit = (page: Page) => page.evaluate(() => document.querySelector('.oh-touch__btn--use')!.getAttribute('aria-disabled') === 'false');

/** Where the camera looks, as a heading in radians (the same sense as the drone's yaw). */
const heading = (page: Page) =>
  page.evaluate(() => {
    const { camera } = (window as any).__oilrig;
    const d = camera.getWorldDirection(camera.position.clone());
    return Math.atan2(-d.x, -d.z);
  });

/**
 * The contrast (WCAG) of a text of the HUD with a white picture behind it, the palest the world
 * can be: from its set color and the middle of its box as drawn without the text. Its shadow is not counted.
 */
async function contrastOverWhite(page: Page, text: string, box: string): Promise<number> {
  const style = await page.addStyleTag({ content: `#app canvas { visibility: hidden } html, body { background: #fff !important } .oh-compass__tape, .oh-compass__mark { visibility: hidden } .oh-compass-deg { font-size: 0 !important }` });
  const { x, y, width, height } = (await page.locator(box).boundingBox())!;
  const png = await page.screenshot({ clip: { x: x + width * 0.3, y: y + height * 0.3, width: width * 0.4, height: height * 0.4 } });
  await style.evaluate((s) => (s as HTMLStyleElement).remove());
  return page.evaluate(
    async ([data, selector]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const luminance = (rgb: ArrayLike<number>) => {
        const [r, gr, b] = [0, 1, 2].map((i) => (rgb[i] <= 10 ? rgb[i] / 255 / 12.92 : ((rgb[i] / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * gr + 0.0722 * b;
      };
      const pixels = g.getImageData(0, 0, img.width, img.height).data;
      let palest = 0;
      for (let i = 0; i < pixels.length; i += 4) palest = Math.max(palest, luminance(pixels.subarray(i, i + 3)));
      const ink = luminance(getComputedStyle(document.querySelector(selector)!).color.match(/[\d.]+/g)!.map(Number));
      return (ink + 0.05) / (palest + 0.05);
    },
    [png.toString('base64'), text],
  );
}

const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

test('a touch screen plays the game: stick, look and buttons, on foot and in the drone', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  const touch = await fingers(page);

  await page.goto('/?touch&offline&q=low&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Join platform' }).tap();
  const controls = page.locator('.oh-touch');
  await expect(controls).toBeVisible();
  // Playing, with no pointer lock: the game goes by its own flag.
  expect(await page.evaluate(() => ({ playing: (window as any).__oilrig.controls.locked, pointerLock: document.pointerLockElement !== null }))).toEqual({ playing: true, pointerLock: false });
  expect(await buttons(page)).toEqual(['jump', 'use', 'view', 'chat', 'menu']);

  // ---- on foot: the stick walks and runs, a drag looks, Jump jumps, and Use waits for something to use
  await expect(page.locator('.oh-touch__btn--jump')).toHaveText('Jump');
  await expect.poll(() => useLit(page)).toBe(false);
  // The stick shows where it is before a thumb has found it.
  const ring = page.locator('.oh-touch__ring');
  await expect(ring).toBeVisible();
  await expect(ring).not.toHaveClass(/is-held/);
  await page.evaluate(() => (window as any).__oilrig.player.teleport([15, 20.05, -6], 0));
  const place = () => page.evaluate(() => [...(window as any).__oilrig.player.position] as number[]);
  const from = await place();
  await touch([1, 150, 280]);
  await expect(ring).toHaveClass(/is-held/);
  const held = await centre(page, '.oh-touch__ring');
  expect(held[0]).toBeCloseTo(150, 0);
  expect(held[1]).toBeCloseTo(280, 0);
  await touch([1, 150, 224]);
  // Facing north (yaw 0), forward is -z.
  await expect.poll(async () => from[2] - (await place())[2]).toBeGreaterThan(1.5);
  expect(Math.abs((await place())[0] - from[0])).toBeLessThan(0.3);
  // Well past the ring it runs.
  await touch([1, 150, 170]);
  await expect(ring).toHaveClass(/is-running/);
  await touch([1, 150, 262]);
  await expect(ring).not.toHaveClass(/is-running/);
  // A second finger looks around while the first stays on the stick.
  const yaw = () => page.evaluate(() => (window as any).__oilrig.controls.yaw as number);
  const yaw0 = await yaw();
  await touch([1, 150, 262], [2, 520, 150]);
  await touch([1, 150, 262], [2, 640, 150]);
  expect((await yaw()) - yaw0).toBeCloseTo(-120 * 0.0045, 2);
  await page.screenshot({ path: testInfo.outputPath('on-foot.png') });
  // With the thumb still on the stick another finger's tap reaches a button (the browser makes
  // no click of such a tap): the view goes behind.
  await touch([1, 150, 262]);
  await touch([1, 150, 262], [3, ...(await centre(page, '.oh-touch__btn--view'))]);
  await touch([1, 150, 262]);
  await page.waitForFunction(() => (window as any).__oilrig.avatars.self?.root.visible);
  await expect(ring).toHaveClass(/is-held/);
  await touch();
  // Let go, it returns to its corner.
  await expect(ring).not.toHaveClass(/is-held/);
  expect((await centre(page, '.oh-touch__ring'))[0]).toBeLessThan(100);
  // And back to the eyes, with a tap of its own.
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--view')));
  await page.waitForFunction(() => !(window as any).__oilrig.avatars.self?.root.visible);
  await page.waitForFunction(() => (window as any).__oilrig.player.motor.state.grounded);
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--jump')));
  await page.waitForFunction(() => !(window as any).__oilrig.player.motor.state.grounded, undefined, { timeout: 2000 });

  // ---- the prompt is a button: a tap on it boards the drone
  await page.evaluate(([x, y, z]) => {
    const { player, controls } = (window as any).__oilrig;
    player.teleport([x, y + 0.05, z + 5.5], 0);
    controls.pitch = 0;
  }, DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');
  const prompt = page.locator('.oh-prompt');
  await expect(prompt).toContainText('Tap');
  await expect(prompt).toContainText('Fly the drone');
  // Once it has popped in, no animation holds its place: Safari keeps the old width's, and the next text sits off the middle.
  await expect.poll(() => prompt.evaluate((p) => p.getAnimations().length)).toBe(0);
  await expect.poll(() => useLit(page)).toBe(true);
  await prompt.tap();
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  await expect.poll(() => buttons(page)).toEqual(['jump', 'use', 'descend', 'home', 'look', 'view', 'chat', 'menu']);
  // Flying, the jump button climbs: an arrow, like descend's.
  await expect(page.locator('.oh-touch__btn--jump')).toHaveAccessibleName('Climb');
  await expect(page.locator('.oh-touch__btn--jump .oh-i')).toBeVisible();
  // What it says of lifting off names the button, not a key.
  await expect(page.locator('.oh-chat__line').last()).toContainText('Hold the up arrow to lift off');
  await page.screenshot({ path: testInfo.outputPath('cabin.png') });

  // ---- the chase view: the instruments come up, and the buttons stand clear above them
  const overlay = page.locator('.oh-flight');
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--view')));
  await page.waitForFunction(() => {
    const { camera, drone } = (window as any).__oilrig;
    return camera.position.distanceTo(drone.group.position) > 8;
  });
  await expect(overlay).toBeVisible();
  await expect(overlay).not.toHaveClass(/oh-flight--summary/);
  const clear = await page.evaluate(() => {
    const pad = document.querySelector('.oh-touch__pad')!.getBoundingClientRect();
    const top = document.querySelector('.oh-touch__top')!.getBoundingClientRect();
    const flight = document.querySelector('.oh-flight')!.getBoundingClientRect();
    return { aboveInstruments: flight.top - pad.bottom, belowTopRow: pad.top - top.bottom, onScreen: pad.right <= innerWidth && flight.bottom <= innerHeight };
  });
  expect(clear.aboveInstruments).toBeGreaterThan(8);
  expect(clear.belowTopRow).toBeGreaterThan(8);
  expect(clear.onScreen).toBe(true);

  // ---- holding the arrow up lifts off
  const flying = () => page.evaluate(() => {
    const { flight, drone } = (window as any).__oilrig;
    return { grounded: flight().grounded as boolean, altitude: drone.pose.altitude as number, yaw: flight().yaw as number };
  });
  const lookingAround = () => page.evaluate(() => (window as any).__oilrig.controls.looking as boolean);
  await touch([1, ...(await centre(page, '.oh-touch__btn--jump'))]);
  await page.waitForFunction(() => {
    const { flight, drone } = (window as any).__oilrig;
    return !flight().grounded && drone.pose.altitude > 8;
  }, undefined, { timeout: 30_000 });
  await touch();
  // Nobody climbs out in the air.
  expect(await useLit(page)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath('chase.png') });

  // ---- a drag on the world steers: the drone turns to where the pilot looks
  const before = await flying();
  await touch([1, 520, 150]);
  await touch([1, 620, 150]);
  await touch();
  await expect.poll(async () => Math.abs(turn(before.yaw, (await flying()).yaw))).toBeGreaterThan(0.3);
  // Let it finish the turn.
  await expect.poll(async () => {
    const a = (await flying()).yaw;
    await page.waitForTimeout(300);
    return Math.abs(turn(a, (await flying()).yaw));
  }).toBeLessThan(0.001);

  // ---- a drag from the eye looks around without turning it, and the view swings back
  const steady = await flying();
  const ahead = await heading(page);
  const eye = await centre(page, '.oh-touch__btn--look');
  await touch([1, ...eye]);
  expect(await lookingAround()).toBe(true);
  await touch([1, eye[0] - 150, eye[1]]);
  await expect.poll(async () => Math.abs(turn(ahead, await heading(page)))).toBeGreaterThan(0.4);
  await page.waitForTimeout(500);
  expect(Math.abs(turn(steady.yaw, (await flying()).yaw))).toBeLessThan(0.03);
  await touch();
  expect(await lookingAround()).toBe(false);
  await expect.poll(async () => Math.abs(turn(ahead, await heading(page)))).toBeLessThan(0.05);
  expect(Math.abs(turn(steady.yaw, (await flying()).yaw))).toBeLessThan(0.03);

  // ---- holding the arrow down descends
  const high = (await flying()).altitude;
  await touch([1, ...(await centre(page, '.oh-touch__btn--descend'))]);
  await expect.poll(async () => high - (await flying()).altitude).toBeGreaterThan(0.5);
  await touch();

  // ---- the house flies home: the autopilot lands it on the helipad, and Use climbs out
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--home')));
  await expect(page.locator('.oh-autopilot')).toBeVisible();
  await page.waitForFunction(() => (window as any).__oilrig.flight().grounded, undefined, { timeout: 90_000 });
  await expect(page.locator('.oh-autopilot')).toBeHidden();
  await expect.poll(() => useLit(page)).toBe(true);
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--use')));
  await page.waitForFunction(() => !(window as any).__oilrig.player.seated);
  await expect.poll(() => buttons(page)).toEqual(['jump', 'use', 'view', 'chat', 'menu']);
  // Still behind: back to the eyes for the rest.
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--view')));

  // ---- the menu, and the way back. A thumb that was on the stick when another finger opened
  // it does not close it again by lifting, also where the browser makes a click of that.
  const playing = () => page.evaluate(() => (window as any).__oilrig.controls.locked as boolean);
  await touch([1, 150, 280]);
  await touch([1, 150, 280], [2, ...(await centre(page, '.oh-touch__btn--menu'))]);
  await touch([1, 150, 280]);
  await expect(page.locator('.oh-menu')).toBeVisible();
  await expect(controls).toBeHidden();
  await touch();
  await page.evaluate(() => (window as any).__oilrig.renderer.domElement.click());
  expect(await playing()).toBe(false);
  await expect(page.locator('.oh-menu')).toBeVisible();
  // The picture is of the menu once it has come in.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => (a.effect?.getComputedTiming().endTime === Infinity ? null : a.finished.catch(() => null)))));
  await page.screenshot({ path: testInfo.outputPath('menu.png') });
  await page.getByRole('button', { name: 'Resume' }).tap();
  await expect(controls).toBeVisible();
  await expect(page.locator('.oh-menu')).toBeHidden();
  expect(await playing()).toBe(true);

  // ---- the chat: its button opens it, Enter sends, and the controls come back
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--chat')));
  const say = page.getByLabel('Chat message');
  await expect(say).toBeFocused();
  await expect(controls).toBeHidden();
  // Open, it ends short of the compass's heading beside it.
  expect(await page.evaluate(() => document.querySelector('.oh-compass-deg')!.getBoundingClientRect().left - document.querySelector('.oh-chat')!.getBoundingClientRect().right)).toBeGreaterThan(4);
  await say.fill('Hello from a phone');
  await say.press('Enter');
  await expect(page.locator('.oh-chat__line').last()).toContainText('Hello from a phone');
  await expect(controls).toBeVisible();
  // And a tap back into the world closes it without sending.
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--chat')));
  await expect(say).toBeFocused();
  await page.touchscreen.tap(600, 250);
  await expect(controls).toBeVisible();
  expect(await page.evaluate(() => (window as any).__oilrig.ui.chatOpen)).toBe(false);

  expect(errors).toEqual([]);
});

test('a chat line that has faded gives up its place to the next', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?touch&offline&q=low&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Join platform' }).tap();
  await expect(page.locator('.oh-touch')).toBeVisible();
  const say = (text: string) => page.evaluate((system) => (window as any).__oilrig.ui.addChat({ system }), text);
  const line = (text: string) => page.locator('.oh-chat__line', { hasText: text });
  // Where a line rests, once it has come in or glided.
  const top = async (text: string) => {
    await line(text).evaluate((l) => Promise.all(l.getAnimations().map((a) => a.finished)));
    return (await line(text).boundingBox())!.y;
  };

  await say('First line');
  await expect(line('First line')).toHaveClass(/is-settled/, { timeout: 20_000 });
  await say('Second line');
  const start = await top('Second line');
  // The chat hangs from under the compass's heading, and the line is the first thing in it.
  const chat = (await page.locator('.oh-chat').boundingBox())!;
  expect(start - chat.y).toBeLessThan(40);
  await say('Third line');
  expect(await top('Third line')).toBeGreaterThan(start + 20);
  // The second line fades before the third, which takes its place.
  await expect(line('Second line')).toHaveClass(/is-settled/, { timeout: 20_000 });

  // Open, the chat shows every line again, in order.
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--chat')));
  await expect(page.getByLabel('Chat message')).toBeFocused();
  const [first, second, third] = [await top('First line'), await top('Second line'), await top('Third line')];
  expect(second).toBeGreaterThan(first + 20);
  expect(third).toBeGreaterThan(second + 20);
  await expect(line('First line')).toHaveCSS('opacity', '1');
});

// The sizes a phone really gives the page, with the insets of its notch and home indicator: held
// upright, and sideways in a browser that keeps its bars (an iPhone 17 Pro's Safari leaves
// 874 × 338, and 292 of height with a second tab open).
const PHONES: { width: number; height: number; insets: { top?: number; right?: number; bottom?: number; left?: number } }[] = [
  { width: 390, height: 844, insets: { top: 62, bottom: 34 } },
  { width: 874, height: 338, insets: { left: 62, right: 62, bottom: 20 } },
  { width: 874, height: 292, insets: { left: 62, right: 62, bottom: 20 } },
];

for (const { width, height, insets } of PHONES) {
  test(`at ${width} × ${height} the pilot's buttons, the instruments and the chat keep clear of each other`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.goto('/?touch&offline&q=low&hour=14&weather=fair&name=Pilot');
    await page.getByRole('button', { name: 'Join platform' }).tap();
    // The picture fills the page whatever the insets: the shade covers all of it, the crosshair
    // marks its middle, and held upright it opens to 90°.
    await expect(page.locator('.oh-touch')).toBeVisible();
    await page.waitForTimeout(300);
    const picture = await page.evaluate(() => {
      const canvas = document.querySelector('#app canvas')!.getBoundingClientRect();
      const dot = document.querySelector('.oh-crosshair')!.getBoundingClientRect();
      const shade = getComputedStyle(document.querySelector('.oh-hud')!, '::before');
      return {
        canvas: [canvas.x, canvas.y, canvas.width, canvas.height],
        crosshair: [dot.x + dot.width / 2 - canvas.width / 2, dot.y + dot.height / 2 - canvas.height / 2],
        shade: [shade.position, shade.left, shade.top, shade.width, shade.height],
        fov: (window as any).__oilrig.camera.fov as number,
      };
    });
    expect(picture.canvas).toEqual([0, 0, width, height]);
    expect(Math.hypot(...picture.crosshair)).toBeLessThan(0.5);
    expect(picture.shade).toEqual(['fixed', '0px', '0px', `${width}px`, `${height}px`]);
    expect(picture.fov).toBe(height > width ? 90 : 72);
    // The heading and the compass's numbers read over anything the player looks down on.
    expect(await contrastOverWhite(page, '.oh-compass-deg', '.oh-compass-deg')).toBeGreaterThan(4.5);
    expect(await contrastOverWhite(page, '.oh-compass__pt', '.oh-compass')).toBeGreaterThan(4.5);
    await page.evaluate(() => (window as any).__oilrig.interact('drone'));
    await page.waitForFunction(() => (window as any).__oilrig.player.seated);
    await expect.poll(() => buttons(page)).toEqual(['jump', 'use', 'descend', 'home', 'look', 'view', 'chat', 'menu']);
    await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--view')));
    await expect(page.locator('.oh-flight')).toBeVisible();
    await expect(page.locator('.oh-flight')).not.toHaveClass(/oh-flight--summary/);
    // A busy chat: its oldest lines give way before it runs under the instruments.
    await page.evaluate(() => {
      for (let i = 1; i <= 6; i++) (window as any).__oilrig.ui.addChat({ system: `Line ${i} of a busy chat, long enough to wrap on a narrow screen and then some.` });
    });
    const fit = await page.evaluate((insets) => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const hud = rect('.oh-hud');
      const pad = rect('.oh-touch__pad');
      const top = rect('.oh-touch__top');
      const flight = rect('.oh-flight');
      const chat = rect('.oh-chat');
      const heading = rect('.oh-compass-deg');
      const stick = rect('.oh-touch__ring');
      const apart = (a: DOMRect, b: DOMRect) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
      const aboard = document.querySelector('.oh-presence')!;
      const inside = (r: DOMRect) => r.left >= hud.left && r.right <= hud.right && r.top >= hud.top && r.bottom <= hud.bottom;
      return {
        // The HUD keeps inside the insets, and the buttons and the instruments inside the HUD.
        hud: [hud.left, hud.top, innerWidth - hud.right, innerHeight - hud.bottom],
        insets: [insets.left ?? 0, insets.top ?? 0, insets.right ?? 0, insets.bottom ?? 0],
        inside: inside(pad) && inside(top) && inside(flight) && inside(stick),
        // The resting stick keeps clear of what is beside it.
        stickClear: Math.min(apart(stick, pad), apart(stick, flight)),
        aboveInstruments: flight.top - pad.bottom,
        belowTopRow: pad.top - top.bottom,
        // Clear of the stick's part of the screen (player/touch.ts STICK_ZONE), where a thumb must find no button.
        rightOfStick: pad.left - innerWidth * 0.42,
        // The chat starts under the compass's heading (which has a row of its own on a narrow screen) or ends short of it.
        chatClearOfHeading: Math.max(chat.top - heading.bottom, heading.left - chat.right),
        chatAboveInstruments: flight.top - chat.bottom,
        // Who is aboard has no room beside the compass on a phone.
        aboardShown: aboard.getClientRects().length > 0,
      };
    }, insets);
    expect(fit.hud).toEqual(fit.insets);
    expect(fit.inside).toBe(true);
    expect(fit.stickClear).toBeGreaterThan(4);
    expect(fit.aboveInstruments).toBeGreaterThan(8);
    expect(fit.belowTopRow).toBeGreaterThan(8);
    if (width > height) expect(fit.rightOfStick).toBeGreaterThan(0);
    expect(fit.chatClearOfHeading).toBeGreaterThan(4);
    expect(fit.chatAboveInstruments).toBeGreaterThan(4);
    expect(fit.aboardShown).toBe(false);
  });
}
