import { type Page, expect, test } from '@playwright/test';
import { DIMS } from '@oilrig/shared';

// Plays the game as a phone held sideways does: the on-screen sticks, look drags and keys,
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
    ['jump', 'use', 'view', 'photo', 'home', 'chat', 'menu'].filter((name) => {
      const b = document.querySelector<HTMLElement>(`.oh-touch__btn--${name}`);
      return !!b && b.getClientRects().length > 0;
    }),
  );

/** Whether the Use key is lit: there is something to use, or a way out of the drone. */
const useLit = (page: Page) => page.evaluate(() => document.querySelector('.oh-touch__btn--use')!.classList.contains('is-lit'));

/** Comes aboard with the touch controls, alone. */
async function join(page: Page) {
  await page.goto('/?touch&offline&q=low&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Join platform' }).tap();
  await expect(page.locator('.oh-touch')).toBeVisible();
}

/** Stands the player in front of the parked drone, in reach of it. */
async function goToDrone(page: Page) {
  await page.evaluate(([x, y, z]) => {
    const { player, controls } = (window as any).__oilrig;
    player.teleport([x, y + 0.05, z + 5.5], 0);
    controls.pitch = 0;
  }, DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');
}

/** A message as another person's reaches the page. */
const hear = (page: Page, text: string) => page.evaluate((text) => (window as any).__oilrig.ui.addChat({ id: text, t: Date.now(), from: 'ana', name: 'Ana', text }), text);
/** A line of the game's own. */
const notice = (page: Page, system: string, notice?: 'act' | 'reply') => page.evaluate((line) => (window as any).__oilrig.ui.addChat(line), { system, notice });

/** Where the camera looks, as a heading in radians (the same sense as the drone's yaw). */
const heading = (page: Page) =>
  page.evaluate(() => {
    const { camera } = (window as any).__oilrig;
    const d = camera.getWorldDirection(camera.position.clone());
    return Math.atan2(-d.x, -d.z);
  });

/**
 * The contrast (WCAG) of texts of the controls with a white picture behind them, the palest the
 * world can be: from their set color and the middle of each one's box as drawn without the text.
 */
async function contrastOverWhite(page: Page, texts: string[]): Promise<Record<string, number>> {
  const inks = await page.evaluate((all) => all.map((t) => {
    const e = document.querySelector(t)!;
    return getComputedStyle(e)[e instanceof SVGElement ? 'fill' : 'color'];
  }), texts);
  const style = await page.addStyleTag({ content: `#app canvas, .oh-touch .oh-i, .oh-touch text { visibility: hidden } html, body { background: #fff !important } .oh-touch * { color: transparent !important }` });
  const found: Record<string, number> = {};
  for (const [i, text] of texts.entries()) {
    const { x, y, width, height } = (await page.locator(text).first().boundingBox())!;
    const png = await page.screenshot({ clip: { x: x + width * 0.3, y: y + height * 0.3, width: width * 0.4, height: height * 0.4 } });
    found[text] = await page.evaluate(
      async ([data, color]) => {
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
        const ink = luminance(color.match(/[\d.]+/g)!.map(Number));
        // The worst pixel, whether the text is the paler of the two or, on a lit key, the darker.
        let worst = Infinity;
        for (let i = 0; i < pixels.length; i += 4) {
          const ground = luminance(pixels.subarray(i, i + 3));
          worst = Math.min(worst, (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05));
        }
        return worst;
      },
      [png.toString('base64'), inks[i]],
    );
  }
  await style.evaluate((s) => (s as HTMLStyleElement).remove());
  return found;
}

const turn = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

test('a touch screen plays the game: sticks, look and keys, on foot and in the drone', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  const touch = await fingers(page);
  const tap = async (key: string) => page.touchscreen.tap(...(await centre(page, `.oh-touch__btn--${key}`)));

  await join(page);
  const controls = page.locator('.oh-touch');
  // Playing, with no pointer lock: the game goes by its own flag.
  expect(await page.evaluate(() => ({ playing: (window as any).__oilrig.controls.locked, pointerLock: document.pointerLockElement !== null }))).toEqual({ playing: true, pointerLock: false });
  expect(await buttons(page)).toEqual(['jump', 'use', 'view', 'photo', 'chat', 'menu']);

  // ---- on foot: the stick walks and runs, a drag looks, Jump jumps, and Use waits for something to use
  expect(await useLit(page)).toBe(false);
  const stick = page.locator('.oh-touch__stick');
  const home = await centre(page, '.oh-touch__stick');
  await page.evaluate(() => (window as any).__oilrig.player.teleport([15, 20.05, -6], 0));
  const place = () => page.evaluate(() => [...(window as any).__oilrig.player.position] as number[]);
  const from = await place();
  // A thumb has the stick from wherever it lands on that side, and the drawn stick stays where it is.
  await touch([1, 200, 250]);
  await touch([1, 200, 194]);
  // Facing north (yaw 0), forward is -z.
  await expect.poll(async () => from[2] - (await place())[2]).toBeGreaterThan(1.5);
  expect(Math.abs((await place())[0] - from[0])).toBeLessThan(0.3);
  expect(await centre(page, '.oh-touch__stick')).toEqual(home);
  // Well past the ring it runs, and goes on running with the thumb eased back.
  await expect(stick).not.toHaveClass(/is-running/);
  await touch([1, 200, 160]);
  await expect(stick).toHaveClass(/is-running/);
  await touch([1, 200, 210]);
  await expect(stick).toHaveClass(/is-running/);
  await touch([1, 200, 232]);
  await expect(stick).not.toHaveClass(/is-running/);
  // A second finger looks around while the first stays on the stick.
  const yaw = () => page.evaluate(() => (window as any).__oilrig.controls.yaw as number);
  const yaw0 = await yaw();
  await touch([1, 200, 232], [2, 420, 150]);
  await touch([1, 200, 232], [2, 540, 150]);
  expect((await yaw()) - yaw0).toBeCloseTo(-120 * 0.0045, 2);
  await touch([1, 200, 232]);
  await page.screenshot({ path: testInfo.outputPath('on-foot.png') });
  // With the thumb still on the stick another finger's tap reaches a key (the browser makes
  // no click of such a tap): the view goes behind.
  await touch([1, 200, 232], [3, ...(await centre(page, '.oh-touch__btn--view'))]);
  await touch([1, 200, 232]);
  await page.waitForFunction(() => (window as any).__oilrig.avatars.self?.root.visible);
  await touch();
  // And back to the eyes, with a tap of its own.
  await tap('view');
  await page.waitForFunction(() => !(window as any).__oilrig.avatars.self?.root.visible);
  await page.waitForFunction(() => (window as any).__oilrig.player.motor.state.grounded);
  await tap('jump');
  await page.waitForFunction(() => !(window as any).__oilrig.player.motor.state.grounded, undefined, { timeout: 2000 });
  // A photo is saved, and says so where the game's news goes.
  const saved = page.waitForEvent('download');
  await tap('photo');
  expect((await saved).suggestedFilename()).toMatch(/^oilrig-.*\.png$/);
  await expect(page.locator('.oh-touch__news')).toHaveText('Photo saved.');
  await expect(page.locator('.oh-toast')).toBeHidden();

  // ---- Use says what it would do, and a double tap boards the drone without climbing out again
  await goToDrone(page);
  await expect.poll(() => useLit(page)).toBe(true);
  await expect(page.locator('.oh-touch__tag')).toHaveText('Fly the drone');
  await expect(page.locator('.oh-prompt')).toBeHidden();
  await tap('use');
  await tap('use');
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => (window as any).__oilrig.player.seated)).toBe(true);
  // Parked on its pad there is nowhere to fly home to.
  expect(await buttons(page)).toEqual(['use', 'view', 'photo', 'chat', 'menu']);
  await expect(page.locator('.oh-touch__btn--use')).toHaveText('Get out');
  // What it says of lifting off names what is on the stick, not a key.
  await expect(page.locator('.oh-chat__line').last()).toContainText('Push UP to lift off');
  await tap('view');
  await page.waitForFunction(() => {
    const { camera, drone } = (window as any).__oilrig;
    return camera.position.distanceTo(drone.group.position) > 8;
  });
  // The readout is the touch screen's own.
  await expect(page.locator('.oh-touch__strip')).toHaveText('Above pad0mSpeed0km/hClimb0.0m/s');
  await expect(page.locator('.oh-flight')).toBeHidden();

  // ---- pushing the right stick up lifts off, and to the side it turns the drone at the same time
  const flying = () => page.evaluate(() => {
    const { flight, drone } = (window as any).__oilrig;
    return { grounded: flight().grounded as boolean, altitude: drone.pose.altitude as number, yaw: flight().yaw as number };
  });
  const [x, y] = await centre(page, '.oh-touch__fly');
  await touch([1, x, y]);
  await touch([1, x, y - 56]);
  await page.waitForFunction(() => {
    const { flight, drone } = (window as any).__oilrig;
    return !flight().grounded && drone.pose.altitude > 8;
  }, undefined, { timeout: 30_000 });
  const climbing = await flying();
  await touch([1, x + 50, y - 56]);
  await expect.poll(async () => turn(climbing.yaw, (await flying()).yaw)).toBeLessThan(-0.5);
  expect((await flying()).altitude).toBeGreaterThan(climbing.altitude + 0.5);
  await touch();
  // Nobody climbs out in the air.
  expect(await buttons(page)).toEqual(['view', 'photo', 'home', 'chat', 'menu']);
  await page.screenshot({ path: testInfo.outputPath('chase.png') });
  // The turn ends soon after the thumb has lifted.
  await expect.poll(async () => {
    const a = (await flying()).yaw;
    await page.waitForTimeout(300);
    return Math.abs(turn(a, (await flying()).yaw));
  }).toBeLessThan(0.001);

  // ---- a drag anywhere else looks around without turning the drone, and the view swings back
  const steady = await flying();
  const ahead = await heading(page);
  await touch([1, 520, 150]);
  await touch([1, 370, 150]);
  await expect.poll(async () => Math.abs(turn(ahead, await heading(page)))).toBeGreaterThan(0.4);
  await page.waitForTimeout(500);
  expect(Math.abs(turn(steady.yaw, (await flying()).yaw))).toBeLessThan(0.03);
  await touch();
  await expect.poll(async () => Math.abs(turn(ahead, await heading(page)))).toBeLessThan(0.05);
  expect(Math.abs(turn(steady.yaw, (await flying()).yaw))).toBeLessThan(0.03);

  // ---- pulling the stick down descends
  const high = (await flying()).altitude;
  await touch([1, x, y]);
  await touch([1, x, y + 56]);
  await expect.poll(async () => high - (await flying()).altitude).toBeGreaterThan(0.5);
  await touch();

  // ---- Fly home: a double tap switches the autopilot on and not off again, a stick takes over,
  // and left alone it lands on the helipad, where Get out climbs out
  const band = page.locator('.oh-dial__caption');
  const homeLit = page.locator('.oh-touch__btn--home.is-lit');
  await tap('home');
  await tap('home');
  // Turning alone takes over, and so does climbing.
  for (const [dx, dy] of [[50, 0], [0, -40]]) {
    await page.waitForTimeout(800);
    await expect(homeLit).toBeVisible();
    await expect(band).not.toHaveText('');
    await touch([1, x, y]);
    await touch([1, x + dx, y + dy]);
    await expect(homeLit).toHaveCount(0);
    await touch();
    await expect(band).toHaveText('');
    if (dx) await tap('home');
  }
  await tap('home');
  await expect(homeLit).toBeVisible();
  await page.waitForFunction(() => (window as any).__oilrig.flight().grounded, undefined, { timeout: 90_000 });
  await expect(page.locator('.oh-chat__line').last()).toContainText('Landed. Tap Get out to leave.');
  await expect.poll(() => buttons(page)).toEqual(['use', 'view', 'photo', 'chat', 'menu']);
  await tap('use');
  await page.waitForFunction(() => !(window as any).__oilrig.player.seated);
  await expect.poll(() => buttons(page)).toEqual(['jump', 'use', 'view', 'photo', 'chat', 'menu']);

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

  expect(errors).toEqual([]);
});

test('what people say is a bubble that opens the chat, and the game has a line for its own news', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await join(page);
  const bubble = page.locator('.oh-touch__bubble');
  const news = page.locator('.oh-touch__news');
  const badge = page.locator('.oh-touch__badge');
  const say = page.getByLabel('Chat message');
  await expect(bubble).toBeHidden();

  // Most of what the game says waits in the chat.
  await notice(page, 'Tide connected.');
  await expect(news).toBeHidden();
  // The two share a column, and the first keeps its place.
  await notice(page, 'Please clear the helipad.', 'act');
  const top = (await news.boundingBox())!.y;
  await hear(page, 'Is the drone free after you?');
  await hear(page, 'I can wait.');
  await expect(bubble).toHaveText('AnaI can wait.');
  await expect(badge).toHaveText('2');
  expect((await news.boundingBox())!.y).toBe(top);
  expect((await bubble.boundingBox())!.y).toBeGreaterThan(top + (await news.boundingBox())!.height);
  // What asks for something now is not replaced by a word on a tap.
  await notice(page, 'You are already on the helipad.', 'reply');
  await expect(news).toHaveText('Please clear the helipad.');

  // A tap on the bubble answers: the field has the focus, and the newest line is in sight above it.
  await bubble.tap();
  await expect(say).toBeFocused();
  await expect(page.locator('.oh-touch')).toBeHidden();
  const newest = (await page.locator('.oh-chat__line').last().boundingBox())!;
  expect(newest.y).toBeGreaterThan(0);
  expect(newest.y + newest.height).toBeLessThanOrEqual((await say.boundingBox())!.y);
  // Many lines later it still is.
  for (let i = 1; i <= 12; i++) await hear(page, `Line ${i} of a busy chat, long enough to wrap on a narrow screen and then some.`);
  await expect(page.locator('.oh-chat__line').last()).toBeInViewport({ ratio: 1 });
  await say.fill('Two minutes');
  await say.press('Enter');
  await expect(page.locator('.oh-touch')).toBeVisible();
  await expect(bubble).toHaveText('YouTwo minutes');
  await expect(badge).toBeHidden();
  await expect(bubble).toBeHidden({ timeout: 5000 });

  // The chat's own button opens it too, and a tap back into the world closes it without sending.
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--chat')));
  await expect(say).toBeFocused();
  await page.touchscreen.tap(195, 600);
  await expect(page.locator('.oh-touch')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__oilrig.ui.chatOpen)).toBe(false);

  // Held sideways the keyboard leaves one row: what the last person said, beside the field.
  await page.setViewportSize({ width: 844, height: 390 });
  await notice(page, 'Tide left.');
  await page.touchscreen.tap(...(await centre(page, '.oh-touch__btn--chat')));
  await expect(say).toBeFocused();
  const row = page.locator('.oh-chat__line:visible');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveText('YouTwo minutes');
  const [line, field] = [(await row.boundingBox())!, (await say.boundingBox())!];
  expect(line.x + line.width).toBeLessThanOrEqual(field.x);
  // In the top 60 px, above any keyboard.
  expect(field.y + field.height).toBeLessThan(60);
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
  test(`at ${width} × ${height} the controls, the readout and the messages keep clear of each other`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets });
    await join(page);
    // The picture fills the page whatever the insets: the shade covers all of it, the crosshair
    // marks its middle, and held upright it opens to 90°.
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

    /** The parts on screen that touch each other or leave the HUD, with a message and a notice up. */
    const clashes = async () => {
      await notice(page, 'The drone is holding off: please clear the helipad.', 'act');
      await hear(page, 'Wind is picking up from the south-west, about 12 knots. Might want to keep it low on the way back.');
      return page.evaluate(() => {
        const hud = document.querySelector('.oh-hud')!.getBoundingClientRect();
        const parts = ['stick', 'fly', 'btn--jump', 'btn--use', 'btn--view', 'btn--photo', 'btn--home', 'top', 'strip', 'bubble', 'news'].flatMap((name) => {
          const e = document.querySelector(`.oh-touch__${name}`)!;
          if (!e.getClientRects().length) return [];
          const r = e.getBoundingClientRect();
          // A stick is drawn a little smaller than its box.
          const rim = name === 'stick' || name === 'fly' ? r.width * 0.06 : 0;
          return [{ name, left: r.left + rim, right: r.right - rim, top: r.top + rim, bottom: r.bottom - rim }];
        });
        const found = parts.filter((p) => p.left < hud.left || p.right > hud.right || p.top < hud.top || p.bottom > hud.bottom).map((p) => `${p.name} leaves the HUD`);
        parts.forEach((a, i) => {
          for (const b of parts.slice(i + 1)) {
            // The keys lie around the ring: their square boxes meet it at the corners.
            if (/fly|btn/.test(a.name) && /fly|btn/.test(b.name)) continue;
            if (Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)) found.push(`${a.name} meets ${b.name}`);
          }
        });
        return found;
      });
    };
    await goToDrone(page);
    expect(await clashes()).toEqual([]);
    // Every word reads over the palest sky.
    for (const [text, contrast] of Object.entries(await contrastOverWhite(page, ['.oh-touch__btn--view', '.oh-touch__btn--jump', '.oh-touch__btn--use', '.oh-dial__rose text', '.oh-touch__bubble', '.oh-touch__news']))) expect(contrast, text).toBeGreaterThan(4.5);

    await page.evaluate(() => (window as any).__oilrig.interact('drone'));
    await page.waitForFunction(() => (window as any).__oilrig.player.seated);
    await expect(page.locator('.oh-touch__strip')).toBeVisible();
    expect(await clashes()).toEqual([]);
    for (const [text, contrast] of Object.entries(await contrastOverWhite(page, ['.oh-touch__strip', '.oh-touch__strip b', '.oh-dial__word--up', '.oh-touch__btn--use']))) expect(contrast, text).toBeGreaterThan(4.5);
    await page.evaluate(() => {
      const flight = (window as any).__oilrig.flight();
      flight.teleport([75, 47, -40], flight.yaw);
    });
    await expect.poll(() => buttons(page)).toEqual(['view', 'photo', 'home', 'chat', 'menu']);
    expect(await clashes()).toEqual([]);
    // Who is aboard has no room on a phone, and the touch controls stand in for the compass strip.
    for (const other of ['.oh-presence', '.oh-compass', '.oh-compass-deg', '.oh-flight']) await expect(page.locator(other)).toBeHidden();
  });
}
