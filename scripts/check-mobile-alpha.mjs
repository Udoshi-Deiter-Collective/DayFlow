// Run after node scripts/package-web-alpha.mjs. Set CHROME_PATH for a system Chromium.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e));
  page.setDefaultTimeout(4000);
  await page.goto(new URL('../out/WidgetHub-Mobile-Alpha.html', import.meta.url).href);
  const tap = (action) => page.locator(`[data-action="${action}"]`).last().tap();
  await page.waitForSelector('#sphere');
  assert.equal(await page.locator('.orb.topic').count(), 6);
  await tap('focus:5');
  await page.waitForSelector('.orb.front[data-action="focus:5"]');
  await tap('focus:5');
  await tap('save:solana');
  await tap('close');
  await tap('digest');
  assert.equal(await page.locator('dialog article').count(), 12);
  await tap('close');

  // Send a real touch sequence through Chromium to catch accidental taps after a drag.
  const session = await page.context().newCDPSession(page);
  const rect = await page.locator('#sphere').boundingBox();
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  const send = (type, touchPoints) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [{ x, y }]);
  for (let i = 1; i <= 9; i++) {
    await send('touchMove', [{ x: x - 11 * i, y: y + 3 * i }]);
  }
  await send('touchEnd', []);
  await page.waitForSelector('.front:not([data-action="focus:5"])');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await tap('desktop');
  await page.waitForSelector('.feed');
  assert.equal(await page.locator('.feed .saved').count(), 1);
  await tap('orbit');
  await page.waitForSelector('#sphere');
  await tap('new');
  await page.fill('#name', 'Jazz Club');
  await page.locator('#editor .primary').tap();
  await page
    .locator('#glance')
    .getByText(/Jazz Club/)
    .first()
    .waitFor();
  await page.reload();
  await page.waitForSelector('#sphere');
  assert.equal(await page.locator('.orb.topic').count(), 7);
  assert.deepEqual(errors, []);
  console.log('Mobile alpha passed');
} finally {
  await browser.close();
}
