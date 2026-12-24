import { expect } from '@playwright/test';
import { setPointerLocked, test } from './game.ts';
import { DIMS } from '@oilrig/shared';

test('flies and lands the Rescue VTOL using the existing Oilrig controls', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?offline&aircraft=rescue-vtol&q=low&hour=14&weather=fair&name=Pilot');
  await page.getByRole('button', { name: 'Join platform' }).click();
  await setPointerLocked(page, true);
  await page.evaluate(([x,y,z]) => (window as any).__oilrig.player.teleport([x, y + 0.05, z + 6.3], 0), DIMS.DRONE.pad);
  await page.waitForFunction(() => (window as any).__oilrig.player.focus === 'drone');
  expect(await page.evaluate(() => (window as any).__oilrig.drone.rescue.validate().nacelleCount)).toBe(4);
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => (window as any).__oilrig.player.seated);
  await expect(page.locator('.oh-flight')).toBeVisible();
  await page.keyboard.down('Space');
  await page.waitForFunction(() => (window as any).__oilrig.drone.pose.altitude > 1);
  await page.keyboard.up('Space');
  await page.keyboard.press('KeyV');
  await page.waitForFunction(() => {
    const { camera, drone } = (window as any).__oilrig;
    return camera.position.distanceTo(drone.group.position) > 13.7;
  });
  await expect(page.locator('.oh-menu')).toBeHidden();
  await page.screenshot({ path: info.outputPath('rescue-flight.png') });
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction(() => (window as any).__oilrig.flight().grounded, undefined, { timeout: 15000 });
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => !(window as any).__oilrig.player.seated);
  expect(errors).toEqual([]);
});
