// Run after node scripts/package-web-alpha.mjs
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(3500);
  await page.route('**/*', (route) =>
    route.request().url().startsWith('file:') ? route.continue() : route.abort(),
  );
  await page.goto(new URL('../out/WidgetHub-Web-Alpha.html', import.meta.url).href);
  const links = page.locator('satellite-links a');
  const edit = async () => {
    await page.keyboard.press('t');
    await page.locator('.sat-edit').click();
  };
  assert.equal(await links.count(), 12);
  assert.deepEqual(await links.locator('b').allTextContents(), [
    'X',
    'Instagram',
    'Facebook',
    'YouTube',
    'LinkedIn',
    'Venmo',
    'Chase',
    'PayPal',
    'Coinbase',
    'Feedly',
    'Reddit',
    'Substack',
  ]);
  assert.equal(await page.locator('satellite-links a[href="https://venmo.com/"]').count(), 1);
  const orbit = page.locator('satellite-links');
  await page.waitForSelector('satellite-links:not([data-paused])');
  const initial = await links.first().evaluate((el) => el.style.transform);
  await page.waitForFunction(
    (start) => document.querySelector('satellite-links a').style.transform !== start,
    initial,
  );
  await page.keyboard.press('Tab');
  await links.first().focus();
  assert.ok(await orbit.evaluate((el) => el.hasAttribute('data-paused')));
  await page.locator('#sphere').focus();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForSelector('satellite-links[data-paused]');
  await edit();
  assert.equal(await page.locator('[data-site="Chase"]').getAttribute('aria-pressed'), 'true');
  await page.fill('.sat-custom [name=label]', 'Test <feed>');
  await page.fill('.sat-custom [name=address]', 'http://example.org/');
  await page.click('.sat-custom button');
  assert.match(await page.innerText('.sat-message'), /HTTPS/);
  await page.fill('.sat-custom [name=address]', 'https://example.org/feed');
  await page.click('.sat-custom button');
  assert.equal(await page.locator('[data-site="PayPal"]').isDisabled(), false);
  await page.click('.sat-save');
  await page.reload();
  assert.equal(await links.count(), 13);
  assert.equal(await links.last().getAttribute('href'), 'https://example.org/feed');
  assert.equal(await links.last().locator('b').textContent(), 'Test <feed>');
  // The paths cross behind the globe but the shortcuts must remain clickable.
  assert.equal(await orbit.locator('.near polyline').count(), 4);
  assert.equal(await orbit.locator('.far polyline').count(), 4);
  for (const width of [320, 390, 761, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const cycles = await orbit.evaluate((el) => {
      const near = new Set();
      const far = new Set();
      for (let t = 0; t <= 126; t += 2) {
        el.elapsed = t;
        el.paint();
        const rects = [];
        for (const link of el.querySelectorAll('a')) {
          const rect = link.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          if (!link.contains(hit) || rect.x < 0 || rect.right > innerWidth)
            return ['blocked', link.href, t];
          const pill = link.querySelector('.sat-pill').getBoundingClientRect();
          if (
            rects.some(
              (other) =>
                pill.left < other.right &&
                pill.right > other.left &&
                pill.top < other.bottom &&
                pill.bottom > other.top,
            )
          )
            return ['overlap', link.href, t];
          rects.push(pill);
          (link.classList.contains('distant') ? far : near).add(link.href);
        }
      }
      return [near.size, far.size];
    });
    assert.deepEqual(cycles, [13, 13], String(width));
  }
  await page.click('.sat-all');
  assert.equal(await orbit.getAttribute('data-arranged'), '');
  for (const width of [320, 390, 760, 761, 800, 1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.ok(
      await links.evaluateAll((nodes) =>
        nodes.every((node) => {
          const r = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
      ),
      String(width),
    );
  }
  await page.click('.sat-all');
  assert.equal(await orbit.getAttribute('data-arranged'), null);
  await page.keyboard.press('p');
  assert.ok(await links.first().isHidden());
  await page.keyboard.press('p');
  await edit();
  await page.click('.sat-reset');
  await page.click('.sat-save');
  assert.equal(await links.count(), 12);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.click('[data-action=menu]');
  await page.click('#sheet [data-action=tune]');
  await page.click('.sat-edit');
  while (await page.locator('.sat-picks button').count())
    await page.locator('.sat-picks button').first().click();
  await page.click('.sat-save');
  assert.equal(await links.count(), 0);
  assert.ok(await page.locator('#sphere').isVisible());
  for (const action of ['menu', 'profile', 'reset', 'restore']) {
    await page.locator(`[data-action="${action}"]:visible`).first().click();
  }
  await page.reload();
  assert.equal(await links.count(), 12);
  await page.evaluate(() => {
    localStorage.removeItem('wh_alpha_satellites_v2');
    localStorage.setItem(
      'wh_alpha_satellites_v1',
      JSON.stringify(['X', { name: 'Personal', url: 'https://example.org/personal' }]),
    );
  });
  await page.reload();
  assert.equal(await links.count(), 13);
  assert.equal(await links.last().getAttribute('href'), 'https://example.org/personal');
  assert.deepEqual(errors, []);
  console.log('Web alpha satellite checks passed.');
} finally {
  await browser.close();
}
