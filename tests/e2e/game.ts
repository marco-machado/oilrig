import { test as base, type Page } from '@playwright/test';

// Headless Chrome can move the real mouse. Install this before navigation in
// every tab, including the second session in the account test.
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(() => {
      Element.prototype.requestPointerLock = () => Promise.reject(new Error('Keyboard-only playtest'));
    });
    await use(context);
  },
});

// Exercise the game's normal lock-change handler without capturing the mouse.
// A refused lock otherwise opens the tablet over the flight instruments.
export async function setPointerLocked(page: Page, locked: boolean) {
  await page.evaluate((locked) => {
    if (locked) {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true, value: (window as any).__oilrig.renderer.domElement,
      });
    } else {
      Reflect.deleteProperty(document, 'pointerLockElement');
    }
    document.dispatchEvent(new Event('pointerlockchange'));
  }, locked);
}
