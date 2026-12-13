// Run against a deployed Studio. Uses only the public catalogue and disposable browser storage.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = new URL(process.env.STUDIO_ORIGIN || 'https://media.loftwah.com').origin;
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const width of [1366, 390, 768, 320]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 1366 ? 880 : 844 },
      hasTouch: width <= 768,
      reducedMotion: width === 390 ? 'reduce' : 'no-preference',
    });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(8500);
    await p.goto(origin + '/editions', { waitUntil: 'domcontentloaded' });
    const click = (action) =>
      p
        .locator('[data-do=' + action + ']')
        .first()
        .click();
    const shot = async (name) => {
      await p.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter((i) => i.getBoundingClientRect().top < innerHeight)
            .map((i) => i.decode()),
        );
      });
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
      if (process.env.STUDIO_BROWSER_EVIDENCE)
        await p.screenshot({
          path: process.env.STUDIO_BROWSER_EVIDENCE + '/' + width + name + '.jpg',
          quality: 90,
        });
    };
    await p.locator('.hero').waitFor();
    await shot('front');
    await click('play');
    await p.waitForFunction(
      () =>
        document.querySelector('#player video')?.currentTime > 0.05 ||
        document.querySelector('#player img')?.naturalWidth,
    );
    await shot('play');
    await p.keyboard.press('ArrowRight');
    await p.locator('#player .kicker').filter({ hasText: '02 /' }).waitFor();
    await p.keyboard.press('Escape');
    await p.locator('#player').waitFor({ state: 'hidden' });
    await click('next');
    await shot('second');
    await click('remix');
    await p.locator('.name input').fill('A study in colour');
    await click('down');
    const order = await p
      .locator('li [data-do=open]')
      .evaluateAll((els) => els.map((el) => el.dataset.key));
    assert.ok(order.length >= 2);
    await click('share');
    const link = await p.locator('#share input').inputValue();
    assert.equal(new URL(link).searchParams.get('pick'), order.join('.'));
    await shot('share');
    const fresh = await browser.newPage({ viewport: { width, height: 844 } });
    await fresh.goto(link);
    assert.equal((await fresh.locator('h1').innerText()).replace(/\s+/g, ' '), 'A study in colour');
    assert.deepEqual(
      await fresh.locator('.tile .art').evaluateAll((els) => els.map((el) => el.dataset.key)),
      order,
    );
    assert.equal(await fresh.locator('.counter').innerText(), '0');
    await fresh.close();
    await p.keyboard.press('Escape');
    await p.reload();
    await click('mine');
    assert.equal(await p.locator('.name input').inputValue(), 'A study in colour');
    await click('remove');
    assert.equal(await p.locator('li').count(), order.length - 1);
    await click('explore');
    await shot('explore');
    await p.getByRole('searchbox').fill('zzznomatch123');
    assert.equal(await p.locator('.tile').count(), 0);
    await p.getByRole('searchbox').fill('');
    assert.ok(await p.locator('.tile').count());
    await click('save');
    await click('mine');
    await shot('mine');
    assert.deepEqual(errors, []);
    console.log(width, 'passed');
    await p.close();
  }
} finally {
  await browser.close();
}
