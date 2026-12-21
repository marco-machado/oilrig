import { expect, test } from '@playwright/test';

// Explicit opt-in. Even headless Chrome can move the host cursor on macOS.
test.skip(process.env.OILRIG_TEST_POINTER_LOCK !== '1', 'Needs native mouse capture');

test('activating Resume with the keyboard recaptures the game canvas without a click', async ({ page }, testInfo) => {
  await page.goto('/?offline&q=low&hour=12');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const menu = page.locator('.oh-menu');
  const captured = () => page.evaluate(() => document.pointerLockElement === (window as any).__oilrig.renderer.domElement);
  const open = async () => {
    await page.keyboard.press('Tab');
    await expect(button('Resume')).toBeVisible();
    await expect.poll(captured).toBe(false);
  };
  const playing = async () => {
    // Check capture both before and after the tablet fades. No intervening
    // mouse click or movement key may supply a second activation.
    await expect.poll(captured).toBe(true);
    await expect(menu).toBeHidden();
    await expect(page.getByText('Drag to look')).toBeHidden();
    expect(await captured()).toBe(true);
  };
  try {
    await button('Join platform').click({ timeout: 60_000 });
    await playing();
    await open();
    await page.waitForFunction(() => !navigator.userActivation.isActive, undefined, { timeout: 10_000 });
    await page.keyboard.press('Shift+Tab');
    await expect(button('Resume')).toBeFocused();
    await page.keyboard.press('Enter');
    await playing();
    const yaw = () => page.evaluate(() => (window as any).__oilrig.controls.yaw as number);
    await page.mouse.move(480, 340);
    const before = await yaw();
    await page.mouse.move(640, 340);
    await expect.poll(yaw).not.toBe(before);
    await page.screenshot({ path: testInfo.outputPath('tab-recaptured.png') });

    await open();
    await page.locator('.ag-cards').getByRole('button', { name: 'Controls' }).click();
    await expect(page.getByRole('heading', { name: 'On the deck' })).toBeVisible();
    expect(await page.locator('.ag-controls .ag-details').evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('controls.png'), animations: 'disabled' });
    await button('Resume').press('Enter');
    await playing();

    await open();
    await button('Platform map').click();
    const map = page.frameLocator('iframe[title="Platform map"]');
    await expect(map.getByRole('button', { name: 'Close map' })).toBeFocused();
    await button('Resume').press('Enter');
    await playing();

    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab');
      await button('Resume').press('Enter');
      await playing();
    }

    await page.keyboard.press('Escape');
    await expect.poll(captured).toBe(false);
    await page.keyboard.press('w');
    await expect(menu).toBeHidden();
    await expect(page.getByText('Click to capture')).toBeVisible();
    expect(await captured()).toBe(false);
    await open();
    await button('Resume').press('Enter');
    await playing();
    await page.keyboard.press('Escape');
    await expect.poll(captured).toBe(false);
    await page.mouse.click(400, 400);
    await playing();
    await open();
    await button('Resume').click();
    await playing();
  } finally {
    await page.evaluate(() => document.exitPointerLock());
  }
});
