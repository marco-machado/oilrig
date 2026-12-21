import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { DIMS, PROTOCOL_VERSION } from '@oilrig/shared';
import { WebSocket } from 'ws';
import { test } from './game.ts';

async function signup(request: APIRequestContext, origin: string, displayName: string) {
  expect(origin).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):/);
  const stamp = Date.now().toString(36);
  const name = displayName + ' ' + stamp;
  const result = await request.post('/auth/signup', {
    headers: { Origin: origin },
    data: { username: 'crew-' + stamp, displayName: name, password: 'test tablet session' },
  });
  await expect(result).toBeOK();
  return name;
}

async function join(page: Page, origin: string) {
  const name = await signup(page.request, origin, 'Mariner');
  await page.goto('/?q=low');
  await expect(page.locator('#loader')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Join platform' }).click({ timeout: 60_000 });
  await expect(page.locator('.oh-join')).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(page.locator('.oh-menu').getByRole('heading', { name: 'Oilrig' })).toBeFocused();
  return name;
}

test('account drafts survive navigation and resume, but credentials and sessions stay separate', async ({ page, baseURL }) => {
  const original = await join(page, baseURL!);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const name = page.getByLabel('Display name', { exact: true });
  const agent = page.getByLabel('Agent name');
  await button('Account').dblclick();
  await name.fill('New name');
  await button('Password').click();
  await page.getByLabel('Current password').fill('temporary');
  await button('Agents').click();
  await agent.fill('vlt audit');
  await page.keyboard.press('Tab');
  await expect(button('Create key')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button('Map')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(agent).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Account')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.oh-menu')).toBeHidden();
  await page.keyboard.press('Tab');
  await button('Account').click();
  await expect(name).toHaveValue('New name');
  await button('Password').click();
  await expect(page.getByLabel('Current password')).toHaveValue('');
  await button('Agents').click();
  await expect(agent).toHaveValue('vlt audit');
  await button('Leave').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(button('Leave')).toBeFocused();
  await expect(agent).toHaveValue('vlt audit');
  await button('Leave').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Leave' }).click();
  await expect(page.locator('.oh-join')).toBeVisible();
  await button('Join platform').click();
  await expect(page.locator('.oh-join')).toBeHidden();
  await page.keyboard.press('Tab');
  await button('Account').click();
  await expect(name).toHaveValue(original);
  await button('Agents').click();
  await expect(agent).toHaveValue('');
});

test('Crew identifies the local player and tracks another live connection', async ({ page, request, baseURL }) => {
  const original = await join(page, baseURL!);
  const count = page.locator('.ag-presence button').last();
  await expect(count).toHaveText('1 connected');
  await count.click();
  const crew = page.getByRole('region', { name: 'Crew', exact: true });
  await expect(crew.locator('.ag-contact').last()).toContainText(original + 'You');
  await expect(crew.getByRole('button', { name: /Mariner/ })).toHaveCount(0);
  await crew.getByRole('textbox').fill('Shared draft');
  // A second member without a second renderer.
  await signup(request, baseURL!, 'Pilot');
  const contact = crew.getByRole('button', { name: /Pilot/ });
  const cookie = (await request.storageState()).cookies.map(c => c.name + '=' + c.value).join('; ');
  const peer = new WebSocket(baseURL!.replace('http:', 'ws:') + '/ws', { headers: { cookie, Origin: baseURL! } });
  peer.on('open', () => peer.send(JSON.stringify({ type: 'hello', version: PROTOCOL_VERSION, aircraft: DIMS.DRONE.signature })));
  try {
    await expect(count).toHaveText('2 connected');
    await contact.click();
    await crew.getByRole('textbox').fill('Private draft');
  } finally {
    peer.close();
  }
  await expect(count).toHaveText('1 connected');
  await expect(contact).toHaveCount(0);
  await expect(crew.getByRole('textbox')).toHaveValue('Shared draft');
  await page.keyboard.press('Escape');
  await expect(count).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(crew.getByRole('textbox')).toHaveValue('Shared draft');
});

test('all seven pages fit and keep their navigation at desktop, compact and phone sizes', async ({ page, baseURL }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await join(page, baseURL!);
  const footer = page.getByRole('navigation', { name: 'Tablet navigation' });
  const button = (name: string) => footer.getByRole('button', { name, exact: true });
  const positions = () => footer.locator('button:visible').evaluateAll(buttons =>
    buttons.map(b => [b.textContent, b.getBoundingClientRect().x, b.getBoundingClientRect().y]));
  const screenshot = (name: string) => page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
  for (const [width, height] of [[1589, 1172], [888, 589], [347, 589]]) {
    const phone = width === 347;
    await page.setViewportSize({ width, height });
    await expect(button('Pages')).toBeVisible({ visible: phone });
    await expect(page.locator('.ag-display')).toHaveCSS('background-color', /^rgba\(/);
    await screenshot(width + '-Home');
    const home = await positions();
    if (phone) {
      await button('Pages').press('Enter');
      await page.keyboard.press('Tab');
      await expect(button('Map')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(button('Pages')).toBeFocused();
      await expect(button('Map')).toBeHidden();
    }
    for (const [label, title] of [['Map', 'Platform map'], ['Weather', 'Time & weather'], ['Controls'], ['Crew'], ['Settings'], ['Performance'], ['Account']]) {
      if (phone && label !== 'Account') await button('Pages').click();
      await button(label).click();
      const sheet = page.getByRole(label === 'Map' ? 'dialog' : 'region', { name: title ?? label, exact: true });
      await expect(sheet).toBeVisible();
      await expect(page.locator('.ag-display')).toHaveCSS('background-color', /^rgb\(/);
      if (label === 'Map') await expect(page.frameLocator('iframe').locator('#places a').first()).toBeVisible();
      if (label === 'Weather') {
        const marks = await sheet.locator('.ag-marks i').evaluateAll(items => items.map(i => i.getBoundingClientRect().x));
        expect(marks).toHaveLength(49);
        const interval = (marks[48] - marks[0]) / 48;
        expect(marks.every((x, i) => Math.abs(x - marks[0] - interval * i) < 1)).toBe(true);
        await expect(sheet.getByRole('button', { name: 'Fog' })).toBeInViewport({ ratio: 0.99 });
      }
      if (label === 'Controls') {
        await sheet.getByRole('button', { name: 'Touch' }).click();
        await expect(sheet.locator('.ag-keys')).toContainText('Crew');
        await expect(sheet.locator('.ag-keys')).toContainText('Tablet');
        await expect(sheet.locator('.ag-keys')).toContainText('Chat');
        await sheet.getByRole('button', { name: 'Gamepad' }).click();
        await expect(sheet.locator('.ag-keys')).toContainText('Chat');
        await expect(sheet.locator('.ag-keys > div').first()).toBeInViewport({ ratio: 0.99 });
      }
      if (label === 'Settings') {
        await sheet.getByRole('button', { name: 'View & sound' }).click();
        const volume = sheet.getByRole('slider', { name: 'Volume' });
        await expect(volume).toBeInViewport({ ratio: 0.99 });
        await expect(volume).toHaveAttribute('aria-valuetext', '80%');
        await volume.press('ArrowRight');
        await expect(volume).toHaveAttribute('aria-valuetext', '85%');
        await volume.press('ArrowLeft');
      }
      if (label === 'Performance') {
        await expect(sheet.locator('.oh-fps__n')).toHaveText(/^\d+$/);
        await expect(sheet.locator('.oh-pill')).toBeInViewport({ ratio: 0.99 });
      }
      await screenshot(width + '-' + label);
      expect.soft(await positions(), width + ' ' + label).toEqual(home);
      expect.soft(await sheet.evaluate(e => e.scrollWidth - e.clientWidth), width + ' ' + label).toBe(0);
      if (label === 'Performance' && phone) {
        await sheet.getByRole('button', { name: 'Renderer' }).click();
        await expect(sheet.locator('.oh-stats')).toBeVisible();
        expect(await sheet.evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0);
        await screenshot('347-Renderer');
      }
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('.ag-reel')).toBeVisible();
  }
});
