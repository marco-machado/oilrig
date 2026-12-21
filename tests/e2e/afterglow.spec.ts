import { expect } from '@playwright/test';
import { setPointerLocked, test } from './game.ts';

test('T from the tablet focuses chat and accepts movement keys as text', async ({ page }) => {
  await page.goto('/?offline&q=low');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await setPointerLocked(page, true);
  await setPointerLocked(page, false); // Escape releases pointer lock.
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
});

test('tablet changes whole groups and reflects world changes across chapters', async ({ page }) => {
  await page.goto('/?offline&q=low&hour=12&weather=clear');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Join platform').click({ timeout: 60_000 });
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
  await draft.press('Enter');
  await expect(page.locator('.ag-thread')).toContainText('Local test');
  await page.keyboard.press('Escape');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('.ag-weather')).toHaveAttribute('title', 'Fog');
});
