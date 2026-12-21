import { type Page, expect } from '@playwright/test';
import { test } from './game.ts';

// Accounts end to end against the dev server: sign up, come aboard, leave, the same account
// in a second tab, sign out, sign back in. 5175 runs with sign-ups closed (the default).

const CLOSED = process.env.PW_CLOSED_URL ?? 'http://localhost:5175';
const stamp = Date.now().toString(36);
const username = `e2e-${stamp}`;
const displayName = `E2E ${stamp}`;
const password = 'ocean breeze 2026';

const loaded = (page: Page) => page.waitForFunction(() => (window as any).__oilrig?.stats.frames > 5, undefined, { timeout: 60_000 });
const joined = (page: Page) => page.evaluate(() => (window as any).__oilrig.ui.joined as boolean);

test('the signed-in join button keeps the live player count through a failed join', async ({ page }) => {
  const user = { id: 'test', username: 'mariner', displayName: 'Mariner', color: '#92b6d5' };
  await page.route('**/auth/me', (route) => route.fulfill({ json: { user, signups: false } }));
  await page.route('**/auth/signout', (route) => route.fulfill({ json: { ok: true } }));
  await page.route('**/healthz', (route) => route.fulfill({ json: { players: 3 } }));
  await page.routeWebSocket('**/ws', (ws) => {
    ws.onMessage(() => ws.send(JSON.stringify({ type: 'error', code: 'full', message: 'Platform full.' })));
  });
  await page.goto('/?q=low');
  await loaded(page);
  const join = page.getByRole('button', { name: 'Join platform', exact: true });
  const count = page.getByText('3 connected', { exact: true });
  await expect(join).toHaveAccessibleDescription('3 connected');
  await join.getByText('3 connected').click();
  await expect(page.locator('.oh-join__status')).toHaveText('Platform full.');
  await expect(join).toBeEnabled();
  await expect(join).toContainText('3 connected');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('.oh-join__fields')).toBeVisible();
  await expect(count).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveText('Sign in');
});

test('the sign-up page says sign-ups are closed when ALLOW_SIGNUPS is not "true"', async ({ page }) => {
  await page.goto(`${CLOSED}/signup`);
  await expect(page.locator('.oh-signup__card')).toContainText('Sign-ups are closed.');
  await page.goto(`${CLOSED}/?q=low`);
  await loaded(page);
  await expect(page.locator('.oh-join__fields')).toBeVisible();
  await expect(page.locator('a:has-text("Create an account")')).toBeHidden();
});

test('sign up, come aboard, leave, lose the seat to a second tab, sign out and back in', async ({ page, context }) => {
  await page.goto('/signup');
  await page.fill('input[name=username]', username.toUpperCase());
  await page.fill('input[name=display-name]', displayName);
  await page.fill('input[name=password]', password);
  await page.fill('input[name=password-again]', 'not the same');
  await page.click('button:has-text("Create account")');
  await expect(page.locator('.oh-join__status')).toHaveText('The passwords do not match.');
  await page.fill('input[name=password-again]', password);
  await page.click('button:has-text("Create account")');
  await page.waitForURL((u) => u.pathname === '/');

  // Signed in: the start screen offers to come aboard.
  await page.goto('/?q=low');
  await loaded(page);
  await expect(page.locator('.oh-join__who')).toContainText(displayName);
  await page.click('button:has-text("Join platform")');
  await expect.poll(() => joined(page), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('.oh-chat__log')).toContainText(`Welcome, ${displayName}.`);

  // Account pages share the tablet navigation and keep agent credentials under Agents.
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(page.getByLabel('Display name', { exact: true })).toHaveValue(displayName);
  await page.getByRole('button', { name: 'Password', exact: true }).click();
  await expect(page.getByLabel('Current password', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Agents', exact: true }).click();
  await expect(page.getByLabel('Agent name')).toBeVisible();
  await page.getByRole('button', { name: 'Tablet home' }).click();

  // Leave: back to the start screen, still signed in.
  await page.click('.ag-footer button:has-text("Leave")');
  await page.click('.oh-dialog button:has-text("Leave")');
  await expect(page.locator('.oh-join__status')).toHaveText('You left the platform.');
  await expect(page.locator('.oh-join__who')).toContainText(displayName);
  await page.click('button:has-text("Join platform")');
  await expect.poll(() => joined(page), { timeout: 15_000 }).toBe(true);

  // The same account in a second tab takes over; the first is told and stays out.
  const second = await context.newPage();
  await second.goto('/?q=low');
  await loaded(second);
  await second.click('button:has-text("Join platform")');
  await expect.poll(() => joined(second), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('.oh-join__status')).toContainText('Signed in elsewhere', { timeout: 15_000 });
  expect(await joined(page)).toBe(false);
  await second.close();

  // Sign out, then sign back in with the username in any case.
  await page.click('.oh-join__links button:has-text("Sign out")');
  await expect(page.locator('.oh-join__fields')).toBeVisible();
  await page.fill('#oh-user', username);
  await page.fill('#oh-pass', 'wrong password');
  await page.click('button:has-text("Sign in")');
  await expect(page.locator('.oh-join__status')).toHaveText('Wrong username or password.');
  await page.fill('#oh-pass', password);
  await page.click('button:has-text("Sign in")');
  await expect.poll(() => joined(page), { timeout: 15_000 }).toBe(true);
});
