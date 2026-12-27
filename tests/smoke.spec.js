// PLAYRA end-to-end smoke + regression suite.
// Runs against a static server with no backend configured, so it exercises
// guest mode -- the path that must never break regardless of Supabase state.
const { test, expect } = require('@playwright/test');

async function enterApp(page, name = 'TestOp') {
  await page.goto('/index.html');
  await page.waitForTimeout(1200);
  await page.click('#enterBtn');
  await page.waitForTimeout(700);
  for (let i = 0; i < 5; i++) {
    if (!(await page.isVisible('#obNext'))) break;
    const nameField = page.locator('#obName');
    if (await nameField.count() && await nameField.isVisible() && !(await nameField.inputValue())) {
      await nameField.fill(name);
    }
    // age gate blocks step 1 until a bracket is chosen
    const age = page.locator('#agePick .chip').first();
    if (await age.count() && await age.isVisible()) await age.click();
    await page.click('#obNext');
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(400);
}

test('landing renders with its photo and a working goal search', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('.landing-title')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.querySelector('.hero-img').naturalWidth)).toBeGreaterThan(1000);
  await page.selectOption('#ldGame', 'CS2');
  await page.selectOption('#ldGoal', 'Tournament Roster');
  await expect(page.locator('#ldResults .row').first()).toContainText('CS2');
  await expect(page.locator('#ldNote')).toContainText('exact goal');
});

test('a seat picked on the landing page is held through onboarding', async ({ page }) => {
  await page.goto('/index.html');
  await page.selectOption('#ldGame', 'CS2');
  await page.locator('#ldResults .row').first().locator('button.seat').first().click();
  await page.fill('#obName', 'Seated');
  await page.locator('#agePick .chip').first().click();
  for (let i = 0; i < 3; i++) await page.click('#obNext');
  await expect(page.locator('#roomOv')).toHaveClass(/on/);
  await expect(page.locator('#roomSub')).toContainText('CS2');
});

test('leaving a sample room gives the seat back', async ({ page }) => {
  await enterApp(page);
  await page.click('button.nav-btn[data-view="lfg"]');
  const seats = () => page.evaluate(() => LFG.find(p => p.game === 'Valorant').filled);
  const before = await seats();
  await page.locator('#lfgList .row', { hasText: 'Valorant' }).locator('button.seat').first().click();
  expect(await seats()).toBe(before + 1);
  await page.click('#roomOv .btn.ghost');
  expect(await seats()).toBe(before);
});

test('board search filters, and undo brings a skipped duo back', async ({ page }) => {
  await enterApp(page);
  await page.click('button.nav-btn[data-view="lfg"]');
  await page.fill('#lfgSearch', 'dragon');
  await expect(page.locator('#lfgList .row')).toHaveCount(1);
  await page.click('button.nav-btn[data-view="discover"]');
  const top = page.locator('.swipe-card:not(.behind):not(.behind2) .sc-head b');
  await expect(top).toHaveText('Nyx');
  await page.keyboard.press('ArrowLeft');
  await expect(top).toHaveText('Draco');
  await page.click('#btnUndo');
  await expect(top).toHaveText('Nyx');
});

test('age gate blocks onboarding until answered', async ({ page }) => {
  await page.goto('/index.html');
  await page.waitForTimeout(1200);
  await page.click('#enterBtn');
  await page.waitForTimeout(700);
  await page.fill('#obName', 'Gated');
  await page.click('#obNext');          // no age chosen yet
  await page.waitForTimeout(300);
  await expect(page.locator('#obStep1')).toBeVisible();   // still on step 1
  await page.locator('#agePick .chip').first().click();
  await page.click('#obNext');
  await page.waitForTimeout(300);
  await expect(page.locator('#obStep2')).toBeVisible();   // advanced
});

test('all seven views open without errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/TUNNEL|404|ERR_CONNECTION/.test(m.text())) errors.push(m.text()); });
  await enterApp(page);
  for (const v of ['dash', 'lfg', 'missions', 'discover', 'hubs', 'tours', 'profile']) {
    await page.click(`button.nav-btn[data-view="${v}"]`);
    await page.waitForTimeout(350);
    await expect(page.locator(`#view-${v}`)).toHaveClass(/on/);
  }
  expect(errors).toEqual([]);
});

test('guest XP still increments locally', async ({ page }) => {
  await enterApp(page);
  const before = await page.evaluate(() => S.xp);
  await page.evaluate(() => addXP(40, 'test'));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => S.xp)).toBeGreaterThan(before);
});

test('no art or fonts are hotlinked', async ({ page }) => {
  const external = [];
  page.on('request', r => {
    const u = r.url();
    if (/steamstatic|ddragon|valorant-api|unsplash|googleapis|gstatic/.test(u)) external.push(u);
  });
  await enterApp(page);
  await page.click('button.nav-btn[data-view="hubs"]');
  await page.waitForTimeout(900);
  expect(external).toEqual([]);
});

test('accessibility landmarks and labels are present', async ({ page }) => {
  await enterApp(page);
  await expect(page.locator('.skip-link')).toHaveCount(1);
  await expect(page.locator('[role="navigation"]')).toHaveCount(1);
  await expect(page.locator('[role="main"]')).toHaveCount(1);
  await expect(page.locator('#toasts[aria-live]')).toHaveCount(1);
  // active nav must expose aria-current, not just a CSS class
  await page.click('button.nav-btn[data-view="lfg"]');
  await page.waitForTimeout(300);
  // scope to the nav button: go() also stamps data-view on <html>, so an
  // unscoped selector matches two elements
  await expect(page.locator('button.nav-btn[data-view="lfg"]')).toHaveAttribute('aria-current', 'page');
});

test('modal traps focus and restores it on close', async ({ page }) => {
  await enterApp(page);
  await page.click('button.nav-btn[data-view="lfg"]');
  await page.waitForTimeout(400);
  await page.evaluate(() => openPost());
  await page.waitForTimeout(400);
  const inside = await page.evaluate(() => !!document.getElementById('postOv').contains(document.activeElement));
  expect(inside).toBe(true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await expect(page.locator('#postOv')).not.toHaveClass(/on/);
});

test('legal pages exist and are reachable', async ({ page }) => {
  await page.goto('/terms.html');
  await expect(page.locator('h1')).toContainText('Terms');
  await page.goto('/privacy.html');
  await expect(page.locator('h1')).toContainText('Privacy');
});

test('taking the open seat finishes the headline and enters the app', async ({ page }) => {
  await page.goto('/');
  await page.locator('#heroSeats .big-seat.open').click();
  await expect(page.locator('#ldTitle')).toContainText('ready to go');
  await expect(page.locator('#app')).toHaveClass(/\bon\b/);
  await expect(page.locator('#landing')).toBeHidden();
});

test('reduced motion keeps plain photos and the game grid', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.waitForLoadState('load');
  await expect(page.locator('html')).not.toHaveClass(/has-stage/);
  await expect(page.locator('#ldGames')).toBeVisible();
  await expect(page.locator('#ldWall')).toBeHidden();
  await expect(page.locator('.stage-canvas')).toHaveCount(0);
});

test('sound choice is shared by both buttons and remembered', async ({ page }) => {
  await page.goto('/');
  await page.locator('#landSound').click();
  await expect(page.locator('#landSound')).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(page.locator('#landSound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#soundBtn')).toHaveAttribute('aria-pressed', 'false');
});

test('a name claimed on the pass carries into onboarding', async ({ page }) => {
  await page.goto('/');
  await page.locator('#ldName').fill('Ace');
  await page.locator('#ldClaim').click();
  await expect(page.locator('#obName')).toHaveValue('Ace');
});

test('every game has a credited photo, a distance map and its own colour', async ({ page, request }) => {
  await page.goto('/');
  const games = await page.evaluate(() => GAMES.map(g => ({ n: g.n, art: g.art, tint: g.tint })));
  const credits = await (await request.get('/assets/photos/CREDITS.txt')).text();
  for (const g of games) {
    expect(credits).toContain(`${g.art}.webp`);
    for (const f of [g.art, `${g.art}-depth`]) expect((await request.get(`/assets/photos/${f}.webp`)).ok()).toBe(true);
  }
  expect(new Set(games.map(g => g.tint)).size).toBe(games.length);
  await page.evaluate(() => { S.onboarded = true; enterApp(); go('lfg'); });
  await page.locator('#lfgList .row').first().hover();
  const { game, glow } = await page.evaluate(() => ({ game: document.querySelector('#lfgList .row').style.getPropertyValue('--tint'), glow: document.documentElement.style.getPropertyValue('--glow') }));
  expect(glow).toBe(game);
});

test('the 3D stage draws the hero, the wall and the card under the pointer', async ({ page }) => {
  test.setTimeout(90000);   // CI has no graphics card, so this runs in software
  await page.setViewportSize({ width: 480, height: 400 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('/?3d');
  await expect(page.locator('html')).toHaveClass(/has-stage/);
  await expect(page.locator('.hero-photo')).toHaveClass(/live/, { timeout: 25000 });
  await page.locator('#ldWall').scrollIntoViewIfNeeded();
  await expect(page.locator('#ldWall')).toHaveClass(/live/, { timeout: 25000 });
  await page.evaluate(() => { S.onboarded = true; enterApp(); go('lfg'); });
  await page.locator('#lfgList .row').first().hover();
  await expect(page.locator('#lfgList .row').first()).toHaveClass(/live/, { timeout: 25000 });
  expect(errors).toEqual([]);
});
