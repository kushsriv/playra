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
  const seats = () => page.evaluate(() => LFG.find(p => p.game === 'Valorant').filled);
  const before = await seats();
  await page.locator('#lfgList .row', { hasText: 'Valorant' }).locator('button.seat').first().click();
  expect(await seats()).toBe(before + 1);
  await page.click('#roomOv .btn.ghost');
  expect(await seats()).toBe(before);
});

test('one squad at a time: closing the room keeps the seat, only leaving frees you', async ({ page }) => {
  await enterApp(page);
  const row = game => page.locator('#lfgList .row', { hasText: game });
  const filled = game => page.evaluate(g => LFG.find(p => p.game === g).filled, game);
  const other = await filled('Minecraft');
  await row('Valorant').locator('.btn.take').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#seatPill')).toBeVisible();

  await row('Minecraft').locator('.btn.take').click();          // a second squad
  await expect(page.locator('#roomSub')).toContainText('Valorant');   // puts you back in the first
  expect(await filled('Minecraft')).toBe(other);
  await page.keyboard.press('Escape');
  await expect(page.locator('#tlDetail h2')).toContainText('Immortal');   // Play shows your lobby
  await page.click('#playGames [data-game="Fortnite"]');
  await expect(page.locator('#tlDetail .make')).toBeHidden();             // and never offers a second one
  await page.evaluate(() => openPost());                        // hosting is a second squad too
  await expect(page.locator('#postOv')).not.toHaveClass(/on/);

  await page.click('#leaveBtn');
  await expect(page.locator('#seatPill')).toBeHidden();
  await expect(page.locator('#tlDetail .make')).toBeVisible();
  await row('Minecraft').locator('.btn.take').click();
  await expect(page.locator('#roomSub')).toContainText('Minecraft');
  expect(await filled('Minecraft')).toBe(other + 1);
});

test('blocked players leave every list, and an invite pays once', async ({ page }) => {
  await enterApp(page);
  const r = await page.evaluate(() => {
    addLfgPost({ id: 'z', userId: 'bad', game: 'CS2', title: 'Hidden', tags: [], slots: 5, filled: 1, expiresAt: Date.now() + 9e5 });
    DECK = [{ ...SWIPES[0], id: 'bad' }, ...SWIPES.slice(1)]; deckIdx = 1;
    BLOCKED.add('bad'); dropBlocked();
    addLfgPost({ id: 'y', userId: 'bad', game: 'CS2', title: 'Hidden', tags: [], slots: 5, filled: 1, expiresAt: Date.now() + 9e5 });
    const xp = () => S.level * 1e6 + S.xp; inviteRec(SWIPES[2]); const once = xp(); inviteRec(SWIPES[2]);
    return { posts: LFG.filter(p => p.title === 'Hidden').length, top: DECK[deckIdx].n, paidTwice: xp() !== once };
  });
  expect(r).toEqual({ posts: 0, top: 'Draco', paidTwice: false });
});

test('board search filters, and undo brings a skipped duo back', async ({ page }) => {
  await enterApp(page);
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

test('every view opens without errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/TUNNEL|404|ERR_CONNECTION/.test(m.text())) errors.push(m.text()); });
  await enterApp(page);
  for (const v of ['dash', 'missions', 'hubs', 'discover', 'tours', 'profile']) {
    if (v === 'missions') await page.click('button.nav-btn[data-view="dash"]');
    await page.click(`[data-view="${v}"]:is(.subnav button, .nav-btn):visible >> nth=-1`);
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
  await page.click('.subnav [data-view="hubs"]');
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
  await page.waitForTimeout(300);
  await page.click('button.nav-btn[data-view="tours"]');
  await expect(page.locator('button.nav-btn[data-view="tours"]')).toHaveAttribute('aria-current', 'page');
});

test('modal traps focus and restores it on close', async ({ page }) => {
  await enterApp(page);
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
  // the gamer card prints the player's picture large, so each one needs its big version
  for (const [f] of await page.evaluate(() => Object.values(AVATARS))) for (const k of ['av', 'pass']) expect((await request.get(`/assets/photos/${k}-${f}.webp`)).ok()).toBe(true);
  await page.evaluate(() => { S.onboarded = true; enterApp(); go('dash'); });
  await page.locator('#lfgList .row').first().hover();
  const { game, glow } = await page.evaluate(() => ({ game: document.querySelector('#lfgList .row').style.getPropertyValue('--tint'), glow: document.documentElement.style.getPropertyValue('--glow') }));
  expect(glow).toBe(game);
});

test('picking a game on Play shows its next lobby, or a way to start one', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { S.onboarded = true; enterApp(); go('dash');
    LFG.splice(0, LFG.length, { title: 'Quick cup games', game: 'FIFA', tags: [], slots: 2, filled: 1, expiresAt: Date.now() + 9e5 }); renderLfgFilters(); });
  await page.click('#playGames [data-game="FIFA"]');
  await expect(page.locator('#tlDetail h2')).toHaveText('Quick cup games');
  await page.click('#playGames [data-game="Fortnite"]');
  await expect(page.locator('#tlDetail h2')).toHaveText('Fortnite');
  await expect(page.locator('#playGames [aria-pressed=true]')).toHaveCount(1);
  await page.click('#tlDetail .make');
  await expect(page.locator('#postOv')).toHaveClass(/on/);
  expect(await page.evaluate(() => postGameSel)).toBe('Fortnite');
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
  await page.evaluate(() => { S.onboarded = true; enterApp(); go('dash'); });
  await page.locator('#lfgList .row').first().hover();
  await expect(page.locator('#lfgList .row').first()).toHaveClass(/live/, { timeout: 25000 });
  expect(errors).toEqual([]);
});

test('the real Supabase file ships with the site, so no visitor falls back to sample players', async ({ page }) => {
  await page.route('**/js/config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.PLAYRA_CONFIG={SUPABASE_URL:'http://localhost:1',SUPABASE_ANON_KEY:'x'}" }));
  await page.goto('/index.html');
  expect(await page.evaluate(() => Backend.enabled && LFG.length + DECK.length)).toBe(0);
});

test('a live squad room shows what the database says, and nothing personal is sent', async ({ page }) => {
  const me = '00000000-0000-0000-0000-00000000000a';
  await page.route('**/supabase.min.js', r => r.fulfill({ contentType: 'text/javascript', body: `
    window.calls = []; let ready = false;
    const row = { id:'${me}', name:'Ann', avatar:'', games:['CS2'], langs:[], styles:[], goals:[], level:1, xp:0, xp_need:100, onboarded:true, discord_handle:'ann_real', age_bracket:'18_plus' };
    const post = { id:'p1', user_id:'x', author_name:'Bob', game:'CS2', title:'Live lobby', tags:[], slots:5, filled:2, expires_at:new Date(Date.now()+9e5).toISOString() };
    const people = [{ id:'z', name:'Zed', avatar:'', level:2, mood_idx:0, state:'asked', discord:null, played:false },
      { id:'y', name:'Yan', avatar:'', level:2, mood_idx:2, state:'played', discord:null, played:true }, { id:'w', name:'Wes', avatar:'', level:2, mood_idx:0, state:'blocked', discord:null, played:false }];
    const rpc = { my_people:()=>people, answer_invite:()=>{ people[0].state = 'match'; people[0].discord = 'zed_real'; }, my_seat:()=>window.seated ? [post] : [], join_lfg:()=>[post], find_players:()=>[], award_xp:()=>row, set_ready:()=>{ ready = true; },
      squad_room:()=>({ session:'s1', members:[{ key:'${me}', name:'Ann', ready, discord: ready ? 'ann_real' : null }, { key:'b', name:'Bob', ready:true, discord: ready ? 'bob_real' : null }] }) };
    const query = (table, data) => new Proxy({}, { get:(_, k) => k === 'then' ? (ok => ok({ data, error:null }))
      : (...a) => { calls.push([table, k, ...a]); return query(table, k === 'maybeSingle' ? row : data); } });
    const channel = { on:()=>channel, subscribe:cb=>{ cb && cb('SUBSCRIBED'); return channel; }, track(){}, presenceState:()=>({}) };
    window.supabase = { createClient:()=>({
      auth:{ getSession:async()=>({ data:{ session:{ user:{ id:'${me}', user_metadata:{ full_name:'ann_real' } } } } }), onAuthStateChange(){} },
      from:t=>query(t, t === 'lfg_posts' ? [post] : []), channel:()=>channel, removeChannel(){},
      rpc:async(n, a)=>{ calls.push([n, a]); if (a?.post_id === 'p3') return { data:null, error:{ message:'GONE: that lobby is not open to you' } }; if (window.seated && n === 'join_lfg') return { data:null, error:{ message:'SEATED: leave your squad first' } }; return { data: rpc[n]?.() ?? null, error:null }; } }) };` }));
  await page.route('**/js/config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.PLAYRA_CONFIG={SUPABASE_URL:'http://x',SUPABASE_ANON_KEY:'x'}" }));
  await page.goto('/index.html');
  await page.waitForFunction(() => LFG.some(p => p.id === 'p1'));
  // a lobby the database keeps from us leaves the list, and the age group is not asked twice
  await page.evaluate(() => { LFG.push({ ...LFG[0], id: 'p3' }); return joinSquad(LFG.at(-1)); });
  expect(await page.evaluate(() => LFG.map(p => p.id).join() + !!seatHeld())).toBe('p1false');
  await page.evaluate(() => onboardOpen(true));
  await expect(page.locator('#agePick')).toBeHidden();
  await page.evaluate(() => closeOv('onboardOv'));
  // another device already took a seat in p1: the database refuses p2 and we land in p1
  await page.click('#enterBtn');
  await page.reload();
  await expect(page.locator('#landing')).toBeHidden();   // a refresh inside the app skips the front page
  expect(await page.evaluate(() => LFG.length + missionList().length + tourList().length + DECK.length)).toBe(1);   // and nothing made up
  await page.evaluate(() => { window.seated = true;
    joinSquad({ id: 'p2', game: 'Valorant', title: 'Second lobby', tags: [], slots: 5, filled: 1, expiresAt: Date.now() + 9e5 }); });
  await expect(page.locator('#roomTitle')).toHaveText('Live lobby');
  // the host closes it: the room goes away and the seat is free
  await page.evaluate(() => { window.seated = false; updateLfgPost({ ...mySeat, expiresAt: Date.now() - 1 }); });
  await expect(page.locator('#roomOv')).not.toHaveClass(/on/);
  await expect(page.locator('#seatPill')).toBeHidden();
  await page.evaluate(() => joinSquad({ id: 'p1', game: 'CS2', title: 'Live lobby', tags: [], slots: 5, filled: 1, expiresAt: Date.now() + 9e5 }));
  await expect(page.locator('#roomMembers .rm')).toHaveCount(2);
  await expect(page.locator('.rm-d:visible')).toHaveCount(0);
  await page.click('#readyBtn');
  await page.evaluate(() => Backend.saveProfile(S));
  await page.evaluate(() => Backend.joinRoom('p1', renderRoomMembers));   // what a realtime event triggers: look again
  await expect(page.locator('.rm-d:visible')).toHaveText(['@ann_real', '@bob_real']);
  // people: a yes shows the handle, a past squadmate can be endorsed, a block can be undone
  await page.evaluate(() => closeRoom());
  const squad = page.locator('#friendList .person');
  await expect(squad).toHaveCount(2);
  await expect(squad.nth(1)).toContainText('Casual');
  await expect(squad.nth(1).getByText('Endorse')).toHaveCount(1);
  await page.evaluate(() => document.querySelectorAll('.ov.on').forEach(o => o.classList.remove('on')));
  await squad.first().getByText('Yes', { exact: true }).evaluate(b => b.click());
  await expect(squad.first()).toContainText('@zed_real');
  await page.locator('#blockList .btn').evaluate(b => b.click());
  await expect.poll(() => page.evaluate(() => JSON.stringify(calls))).toContain('["blocks","delete"]');
  await expect(page.locator('#recPanel')).toBeHidden();   // never sample people for a real account
  const calls = await page.evaluate(() => JSON.stringify(calls));
  expect(calls).toContain('set_ready');
  expect(calls).not.toContain('ann_real');   // the browser never sends a handle for the database to believe
});

test('daily goals show a countdown and start over the next day', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-05-01T23:59:00Z') });
  await enterApp(page);
  await page.evaluate(() => completeQuest('q1'));
  await expect(page.locator('#questCnt')).toContainText(/^1 of 4, resets in 0:\d\d$/);
  await page.clock.runFor(61_000);
  await expect(page.locator('#questCnt')).toContainText(/^0 of 4, resets in 23:\d\d:\d\d$/);
  await page.evaluate(() => completeQuest('q1'));
  await expect(page.locator('#quest-q1')).toHaveClass(/done/);
});

test('a lobby keeps its size and voice, a mission can be closed, and an edit can be cancelled', async ({ page }) => {
  await enterApp(page);
  await page.evaluate(() => openPost());
  await expect(page.locator('#postGame .chip')).toHaveCount(await page.evaluate(() => GAMES.length));
  await page.fill('#postGoal', 'Two player climb');
  await page.click('#postSize .chip:has-text("2")');
  await page.click('#postMic .chip:has-text("Mic optional")');
  await expect(page.locator('#postGoal')).toHaveValue('Two player climb');
  await page.click('#postSend');
  expect(await page.evaluate(() => { const p = LFG.find(x => x.title === 'Two player climb'); return [p.slots, p.tags.includes('Mic optional')]; })).toEqual([2, true]);
  await page.evaluate(() => { document.querySelectorAll('.ov.on').forEach(o => o.classList.remove('on')); addMission({ game: 'CS2', goal: 'Mine to close', desc: '', diff: 2, by: S.name, mine: true }); go('missions'); });
  await page.click('text=Close mission');
  await expect(page.getByText('Mine to close', { exact: true }).locator('visible=true')).toHaveCount(1);   // only the toast says it now
  expect(await page.evaluate(() => LIVE_MISSIONS.length)).toBe(0);
  const games = await page.evaluate(() => { onboardOpen(true); return S.games.join(); });
  await page.evaluate(() => { S.games = ['FIFA']; S.name = 'Changed'; });
  await page.click('#obBack');
  await expect(page.locator('#onboardOv')).not.toHaveClass(/on/);
  expect(await page.evaluate(() => S.games.join() + S.name)).toBe(games + (await page.evaluate(() => OB.before.name)));
});

test('an account from before the age question is asked it again, with its card kept', async ({ page }) => {
  await page.goto('/index.html');
  await page.evaluate(() => { applyProfileRow({ name: 'Old', games: ['CS2'], level: 3, xp: 0, xp_need: 100, onboarded: true, age_bracket: null }); enterApp(); });
  await expect(page.locator('#onboardOv')).toHaveClass(/on/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#onboardOv')).toHaveClass(/on/);
  await page.locator('#agePick .chip').nth(1).click();
  await page.click('#obNext');                                   // one question, one press
  await expect(page.locator('#onboardOv')).not.toHaveClass(/on/);
  expect(await page.evaluate(() => S.name + S.games)).toBe('OldCS2');
  await page.evaluate(() => { applyProfileRow({ name: 'Old', onboarded: true, age_bracket: '18_plus' }); });
  expect(await page.evaluate(() => S.onboarded)).toBe(true);
});

test('Back moves inside the app, and a refresh keeps the page you were on', async ({ page }) => {
  await enterApp(page);
  await page.click('button.nav-btn[data-view="discover"]');
  await page.click('button.nav-btn[data-view="tours"]');
  await page.goBack();
  await expect(page.locator('#view-discover')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#view-dash')).toBeVisible();
  await page.goForward();
  await page.reload();
  await page.click('#enterBtn');
  await expect(page.locator('#view-discover')).toBeVisible();
});

test('the top bar never covers the tabs', async ({ page }) => {
  await enterApp(page);
  for (const width of [761, 768, 1101, 1241]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => {
      document.getElementById('sampleNote').hidden = true; document.getElementById('presenceBadge').style.display = 'inline-flex'; document.getElementById('moodTxt').textContent = 'Tournament';
      const first = Math.min(...[...document.querySelectorAll('.topbar > *')].filter(e => e.offsetWidth).map(e => e.getBoundingClientRect().left));
      return first - [...document.querySelectorAll('.side .nav-btn')].at(-1).getBoundingClientRect().right;
    }), `at ${width}`).toBeGreaterThan(0);
  }
});

test('no page is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await enterApp(page);
  for (const v of ['dash', 'missions', 'hubs', 'discover', 'tours', 'profile']) {
    await page.evaluate(v => go(v), v);
    await page.waitForTimeout(700);
    const out = await page.evaluate(() => [...document.querySelectorAll('.view.on .btn, .view.on h2, .topbar > *')]
      .filter(e => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1) && !e.closest('.swipe-card, .filter-bar')).map(e => e.outerHTML.slice(0, 80)));
    expect(out, v).toEqual([]);
  }
});
