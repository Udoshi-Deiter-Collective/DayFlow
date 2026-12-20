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
  await page.context().setOffline(true);
  const requests = [];
  page.on('request', (request) => {
    if (request.url().startsWith('http')) requests.push(request.url());
  });
  page.on('pageerror', (e) => errors.push(e));
  page.setDefaultTimeout(4000);
  await page.goto(new URL('../out/DayFlow-Mobile-Alpha.html', import.meta.url).href);
  const tap = (action) => page.locator(`[data-action="${action}"]`).last().tap();
  const openMoreSettings = async () => {
    await page.locator('#nav-menu-trigger').tap();
    await tap('menu');
  };
  await page.waitForSelector('#sphere');
  assert.equal(await page.locator('#sphere .orb').count(), 15);
  assert.equal(await page.locator('.headline-row').count(), 15);
  assert.equal(await page.locator('#sphere .front').count(), 1);
  assert.ok((await page.locator('#sphere .rear').count()) > 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await page.locator('html').getAttribute('data-appearance'), 'dark');
  await openMoreSettings();
  await tap('appearance:light');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-appearance'), 'light');
  assert.deepEqual(requests, []);
  await tap('choose');
  await page.locator('#find-interest').fill('world');
  await page.getByRole('checkbox', { name: 'World news' }).uncheck();
  await page.getByRole('button', { name: 'Apply interests' }).tap();
  await tap('index');
  assert.equal(await page.locator('dialog .index-row').count(), 14);
  await tap('jump:solana');
  await page.locator('.explore').tap();
  await page.locator('dialog [data-action="bookmark:solana"]').tap();
  await tap('close');
  assert.equal(await page.locator('.selected-topic').innerText(), 'Solana');
  await openMoreSettings();
  await tap('digest');
  assert.ok((await page.locator('dialog article').count()) > 20);
  assert.ok((await page.locator('dialog [data-origin="Sample"]').count()) > 20);
  await tap('close');

  // Send a real touch sequence through Chromium to catch accidental taps after a drag.
  const session = await page.context().newCDPSession(page);
  await page.locator('#sphere').scrollIntoViewIfNeeded();
  const rect = await page.locator('#sphere').boundingBox();
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  const send = (type, touchPoints) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const projection = () =>
    page
      .locator('#sphere .orb')
      .evaluateAll((nodes) => nodes.map((node) => [node.style.transform, node.style.zIndex]));
  const start = await projection();
  await send('touchStart', [{ x, y }]);
  for (let i = 1; i <= 9; i++) {
    await send('touchMove', [{ x: x - 11 * i, y: y + 3 * i }]);
  }
  const dragged = await projection();
  assert.notDeepEqual(
    dragged.map((node) => node[0]),
    start.map((node) => node[0]),
  );
  assert.notDeepEqual(
    dragged.map((node) => node[1]),
    start.map((node) => node[1]),
  );
  await send('touchEnd', []);
  await page.waitForFunction(
    () => document.querySelector('.selected-topic').textContent !== 'Solana',
  );
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.equal(await page.locator('.spread').count(), 0);
  await page.keyboard.press('ArrowRight');
  await tap('view:Saved');
  await page.waitForSelector('.feed');
  assert.equal(await page.locator('.feed .saved').count(), 1);
  await tap('view:Orbit');
  await page.waitForSelector('#sphere');
  await openMoreSettings();
  await tap('new');
  await page.fill('#name', 'Jazz Club');
  await page.locator('#editor .primary').tap();
  assert.equal(await page.locator('.selected-topic').innerText(), 'Jazz Club');
  await page.reload();
  await tap('index');
  assert.equal(await page.locator('dialog .index-row').count(), 15);
  assert.equal(await page.locator('dialog [data-action="jump:world"]').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Mobile alpha passed');
} finally {
  await browser.close();
}
