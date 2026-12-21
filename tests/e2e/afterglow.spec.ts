import { expect } from '@playwright/test';
import { setPointerLocked, test } from './game.ts';

test('Resume returns to playable mouse and keyboard controls when pointer lock fails', async ({ page }, testInfo) => {
  await page.goto('/?offline&q=low&hour=12');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  const menu = page.locator('.oh-menu');
  const hint = page.getByText('Drag to look', { exact: true });
  const resume = page.getByRole('button', { name: 'Resume' });
  const view = () => page.evaluate(() => {
    const { yaw, pitch } = (window as any).__oilrig.controls;
    return { yaw, pitch };
  });

  // Simulate losing capture, then refuse the request from the Resume button.
  await setPointerLocked(page, true);
  await setPointerLocked(page, false);
  await page.keyboard.press('Tab');
  await resume.click();
  await expect(menu).toBeHidden();
  await expect(hint).toBeVisible();
  await expect(page.getByText('Click to capture')).toBeVisible();
  await expect(page.locator('.oh-compass')).toBeVisible();
  const before = await view();
  await page.mouse.move(400, 400);
  expect(await view()).toEqual(before);
  await page.mouse.down();
  await page.mouse.move(520, 360, { steps: 3 });
  await page.mouse.up();
  const after = await view();
  expect(after.yaw).toBeLessThan(before.yaw);
  expect(after.pitch).toBeGreaterThan(before.pitch);
  await page.mouse.move(650, 450);
  expect(await view()).toEqual(after);
  await page.keyboard.down('w');
  expect(await page.evaluate(() => (window as any).__oilrig.controls.sample(0).forward)).toBe(1);
  await page.keyboard.up('w');

  await page.keyboard.press('Tab');
  await expect(resume).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(resume).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(hint).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('drag-look.png') });
  await setPointerLocked(page, true);
  await expect(hint).toBeHidden();
  await expect(menu).toBeHidden();
  await page.mouse.move(720, 450);
  expect((await view()).yaw).toBeLessThan(after.yaw);
});

test('a click with slight movement retries capture, but looking around by dragging does not', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await page.evaluate(() => {
    (window as any).attempts = 0;
    Element.prototype.requestPointerLock = async () => {
      (window as any).attempts++;
      throw new DOMException('Requires a gesture', 'NotAllowedError');
    };
  });
  const attempts = () => page.evaluate(() => (window as any).attempts);
  await page.mouse.move(350, 310);
  await page.mouse.down();
  await page.mouse.move(410, 310);
  await page.mouse.move(350, 310);
  await page.mouse.up();
  expect(await attempts()).toBe(0);
  await page.mouse.down();
  await page.mouse.move(351, 311);
  await page.mouse.up();
  expect(await attempts()).toBe(1);
});

test('Tab navigates, L holds the crew list and Escape keeps the mouse free', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  const menu = page.locator('.oh-menu');
  const crew = page.locator('.oh-aboard');
  await page.keyboard.down('l');
  await expect(crew).toBeVisible();
  await page.keyboard.up('l');
  await expect(crew).toBeHidden();
  await page.keyboard.down('Tab');
  await page.keyboard.down('Tab');
  await page.keyboard.up('Tab');
  await expect(menu).toBeVisible();
  await expect(crew).toBeHidden();
  await page.evaluate(() => {
    (window as any).attempts = 0;
    Element.prototype.requestPointerLock = async () => {
      (window as any).attempts++;
      throw new DOMException('Requires a gesture', 'NotAllowedError');
    };
  });
  const attempts = () => page.evaluate(() => (window as any).attempts);
  await page.keyboard.press('Tab');
  await expect(menu.locator('.ag-presence button').last()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(menu.locator('.ag-presence button').first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Resume' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menu.locator('.ag-presence button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('w');
  await expect(menu).toBeHidden();
  expect(await attempts()).toBe(0);
  await page.mouse.click(400, 400);
  expect(await attempts()).toBe(1);
});

test('a fast Resume captures as soon as the previous lock exits', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await setPointerLocked(page, true);
  await page.evaluate(() => {
    // Hold the unlock notification until after resuming.
    document.exitPointerLock = () => {};
    Element.prototype.requestPointerLock = async function () {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: this });
      document.dispatchEvent(new Event('pointerlockchange'));
    };
  });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await setPointerLocked(page, false);
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(page.getByText('Drag to look')).toBeHidden();
  expect(await page.evaluate(() => document.pointerLockElement?.tagName)).toBe('CANVAS');
});

test('Resume stays in play if the browser grants and immediately revokes capture', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await page.keyboard.press('Tab');
  await expect(page.locator('.oh-menu')).toBeVisible();
  await page.evaluate(() => {
    let revoke = true;
    Element.prototype.requestPointerLock = async function () {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: this });
      document.dispatchEvent(new Event('pointerlockchange'));
      if (revoke) {
        revoke = false;
        Reflect.deleteProperty(document, 'pointerLockElement');
        document.dispatchEvent(new Event('pointerlockchange'));
      }
    };
  });
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(page.getByText('Drag to look')).toBeVisible();
  await page.mouse.click(400, 400);
  await expect(page.getByText('Drag to look')).toBeHidden();
  await expect(page.locator('.oh-menu')).toBeHidden();
  await setPointerLocked(page, false);
  await expect(page.locator('.oh-menu')).toBeHidden();
});

test('Resume from a section allows the next movement key to restore capture', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await setPointerLocked(page, true);
  await setPointerLocked(page, false);
  await page.keyboard.press('Tab');
  await page.locator('.ag-cards').getByRole('button', { name: 'Controls', exact: true }).click();
  await page.evaluate(() => {
    let gesture = false;
    document.addEventListener('keydown', (e) => { gesture = e.key === 'w'; }, true);
    Element.prototype.requestPointerLock = async function () {
      if (!gesture) throw new DOMException('Requires a gesture', 'NotAllowedError');
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: this });
      document.dispatchEvent(new Event('pointerlockchange'));
    };
  });
  await page.keyboard.press('Tab');
  await expect(page.locator('.ag-presence button').first()).toBeFocused();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(page.getByText('Drag to look')).toBeVisible();
  await page.keyboard.press('w');
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.tagName)).toBe('CANVAS');
  await expect(page.getByText('Drag to look')).toBeHidden();
});

for (const action of ['click', 'Enter']) test(`Resume via ${action} recovers from a temporary native unlock cooldown without a second gesture`, async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await setPointerLocked(page, true);
  await setPointerLocked(page, false);
  await page.keyboard.press('Tab');
  await page.evaluate(() => {
    const ready = performance.now() + 800;
    Element.prototype.requestPointerLock = async function () {
      if (performance.now() < ready) throw new DOMException('Recently unlocked', 'SecurityError');
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: this });
      document.dispatchEvent(new Event('pointerlockchange'));
    };
  });
  const resume = page.getByRole('button', { name: 'Resume' });
  if (action === 'click') await resume.click();
  else await resume.press('Enter');
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.tagName)).toBe('CANVAS');
});

test('reopening the tablet cancels recapture and Escape cancels a confirmation first', async ({ page }) => {
  await page.goto('/?offline&q=low');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Join platform').click({ timeout: 60_000 });
  await setPointerLocked(page, true);
  await setPointerLocked(page, false);
  await page.keyboard.press('Tab');
  await page.evaluate(() => {
    (window as any).attempts = 0;
    Element.prototype.requestPointerLock = async () => {
      (window as any).attempts++;
      throw new DOMException('Recently unlocked', 'SecurityError');
    };
  });
  await button('Resume').click();
  await page.keyboard.press('Tab');
  await button('Leave').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Leave' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Pass the entire post-Escape cooldown and check that no new request ran.
  await page.waitForTimeout(1400);
  await expect(button('Resume')).toBeVisible();
  expect(await page.evaluate(() => (window as any).attempts)).toBe(1);
});

test('the tablet can open and resume without a pointer lock API', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 700, height: 880 });
  await page.goto('/?offline&q=low&hour=12');
  await page.evaluate(() => Reflect.deleteProperty(Element.prototype, 'requestPointerLock'));
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  const open = page.getByRole('button', { name: 'Open tablet' });
  await expect(open).toBeEnabled();
  await open.click();
  await page.locator('.ag-cards').getByRole('button', { name: 'Controls', exact: true }).click();
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(open).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('narrow.png') });
});

test('T from the tablet focuses chat and accepts movement keys as text', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await page.keyboard.press('Tab');
  const tablet = page.getByRole('region', { name: 'Tablet pages' });
  await expect(tablet).toBeVisible();

  await page.keyboard.press('t');
  const input = page.getByRole('textbox', { name: 'Chat message' });
  await expect(input).toBeFocused();
  await expect(tablet).toBeHidden();
  await page.keyboard.type('wasd');
  await expect(input).toHaveValue('wasd');
  await page.keyboard.press('Enter');
  await expect(page.locator('.oh-chat__log')).toContainText('wasd');
  await expect(input).toBeHidden();
  await expect(page.getByText('Drag to look')).toBeVisible();
});

test('tablet changes whole groups and reflects world changes across chapters', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=12&weather=clear');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Join platform').click({ timeout: 60_000 });
  await page.keyboard.press('Tab');
  const cards = page.getByRole('region', { name: 'Tablet pages' }).locator('.oh-nav__item:visible');
  await expect(cards).toHaveText(['Platform map', 'Time & weather', 'Controls']);
  await button('Next cards').click();
  await expect(cards).toHaveText(['Crew', 'Settings', 'Performance']);
  await page.keyboard.down('ArrowLeft');
  expect(await page.evaluate(() => (window as any).__oilrig.controls.sample(0).right)).toBe(0);
  // A held arrow should turn just one page, even with keyboard auto-repeat.
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.up('ArrowLeft');
  await expect(cards).toHaveText(['Platform map', 'Time & weather', 'Controls']);
  await button('Time & weather').click();
  await expect(page.locator('.oh-clock__time')).toHaveText('12:00');
  await expect(button('Paused')).toHaveAttribute('aria-pressed', 'true');
  await button('Fog').click();
  // The simulated weather blends over 25 seconds. Its kind changes at the midpoint.
  await expect(button('Fog')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.oh[data-weather]')).toHaveAttribute('data-weather', 'fog', { timeout: 30_000 });
  await page.getByRole('slider', { name: 'Time of day' }).press('Home');
  await expect(page.locator('.oh[data-phase]')).toHaveAttribute('data-phase', 'Night');
  await expect(page.locator('.oh-clock__time')).toHaveText('00:00');
  await button('Controls').click();
  await button('Manta').click();
  await expect(page.getByRole('heading', { name: 'Flying the Manta' })).toBeVisible();
  await button('Settings').click();
  await button('View & sound').click();
  await expect(page.getByRole('slider', { name: 'Volume' })).toBeVisible();
  await button('Crew').click();
  const draft = page.getByRole('textbox', { name: 'Crew message' });
  await draft.fill('Local test');
  await draft.press('Tab');
  await expect(draft).not.toBeFocused();
  await expect(page.locator('.oh-menu')).toBeVisible();
  await draft.press('Enter');
  await expect(page.locator('.ag-thread')).toContainText('Local test');
  await button('Tablet home').click();
  await expect(cards).toHaveCount(3);
  await expect(page.locator('.ag-weather')).toHaveAttribute('title', 'Fog');
});
