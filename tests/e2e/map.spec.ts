import { expect } from '@playwright/test';
import { test } from './game.ts';
import { getLayout } from '@oilrig/shared/layout/index.ts';

test('the map covers every named place and supports direct links', async ({ page }) => {
  await page.goto('/map.html#elevator-landing');
  await expect(page.locator('h2')).toHaveText('Elevator (boat landing)');
  await expect(page.locator('img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Top view' }).click();
  await page.getByRole('button', { name: '3D view' }).click();
  const ids = [];
  for (const tab of await page.locator('#levels a').all()) {
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'true');
    for (const link of await page.locator('#places a').all()) {
      const href = await link.getAttribute('href');
      const id = href!.slice(1);
      ids.push(id);
      await page.locator(`.marker[href="${href}"] .badge`).click();
      await expect(link).toHaveAttribute('aria-current', 'true');
      await expect(page.locator('code')).toHaveText(id);
    }
  }
  expect(ids.sort()).toEqual(getLayout().places.map(p => p.id).sort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'Main deck', exact: true }).click();
  await page.locator('.marker[href="#firepit"] .badge').click();
  await expect(page.locator('h2')).toHaveText('Firepit lounge');
  await page.locator('#places a[href="#helipad"]').click();
  await expect(page.locator('.marker[aria-current=true]')).toHaveAttribute('href', '#helipad');
  await page.reload();
  await expect(page.locator('h2')).toHaveText('Helipad');
});

test('the overhead chart still works without WebGL or motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('/map.html#walkway-west');
  await expect(page.locator('#chart > svg')).toBeVisible();
  await expect(page.locator('#view')).toBeHidden();
  await page.locator('.marker[href="#tower-top"] .badge').click();
  await expect(page.locator('h2')).toHaveText('Stair tower, top');
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('the in-game map stays over the world and returns focus to the menu', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?offline&q=low&hour=11');
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await page.keyboard.press('Tab');
  const opener = page.getByRole('button', { name: 'Platform map', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Platform map' });
  const map = page.frameLocator('iframe[title="Platform map"]');
  const enabled = () => page.evaluate(() => (window as any).__oilrig.controls.enabled);
  await opener.click();
  await expect(dialog).toBeVisible();
  expect(await enabled()).toBe(false);
  await map.getByRole('button', { name: 'Pin on HUD' }).click();
  await expect(map.getByRole('button', { name: 'Unpin from HUD' })).toBeVisible();
  await expect(page.locator('.ag-waypoint')).toContainText('Terrace');
  const history = await page.evaluate(() => window.history.length);
  await map.getByRole('link', { name: 'Landing', exact: true }).click();
  await map.locator('#places a[href="#elevator-landing"]').click();
  await expect(map.locator('h2')).toHaveText('Elevator (boat landing)');
  expect(await page.evaluate(() => window.history.length)).toBe(history);
  await map.getByRole('button', { name: 'Close map' }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  // The dialog hides and hands focus back at once; its close event, which frees the controls, comes a task later.
  await expect.poll(enabled).toBe(true);
  await page.keyboard.press('Enter');
  await expect(map.locator('h2')).toHaveText('Elevator (boat landing)');
  await map.getByRole('button', { name: 'Close map' }).click();
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.locator('.oh-map iframe')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(map.getByRole('button', { name: 'Close map' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(map.locator('#levels a').first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(map.getByRole('button', { name: 'Close map' })).toBeFocused();
  await map.getByRole('button', { name: 'Top view' }).click();
  const switchView = map.getByRole('button', { name: '3D view' });
  await expect(switchView).toHaveAccessibleDescription('Currently in top view');
  await expect(switchView).not.toHaveAttribute('aria-pressed');
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(switchView).toBeVisible();
  await expect(map.locator('body')).toHaveClass(/overhead/);
  await page.getByRole('button', { name: 'Resume' }).click();
  await expect(page.locator('.oh-menu')).toBeHidden();
  await expect(page.locator('.oh-map iframe')).toHaveCount(0);
  await expect.poll(enabled).toBe(true);
  expect(errors).toEqual([]);
});
