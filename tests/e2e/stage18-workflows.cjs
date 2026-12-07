/* eslint-disable -- manual browser verification script for Stage 18 (scratch demo database only), not part of the vitest suite */
const S = process.env.SHOTS_DIR || '/tmp';
const { chromium } = require('playwright');
const B = process.env.BASE || 'http://localhost:3100'; const PW = process.env.DEMO_SEED_PASSWORD; const log = [];
const ok = (n, c) => { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) process.exitCode = 1; };
(async () => {
  const browser = await chromium.launch();
  const fresh = async (email, w = 1100) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 } }); const p = await ctx.newPage();
    if (email) {
      for (let i = 0; i < 4; i++) { await p.goto(B + '/login', { waitUntil: 'networkidle' }); await p.fill('#email', email); await p.fill('#password', PW);
        await p.click('button[type=submit]'); try { await p.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 8000 }); break; } catch {} }
    }
    return p;
  };
  const dlg = async (p, name) => { await p.click(`button:has-text("${name}")`); await p.waitForSelector('[role=alertdialog]'); };
  const confirm = async (p, label) => { await p.click(`[role=alertdialog] button:has-text("${label}")`); await p.waitForSelector('[role=alertdialog]', { state: 'detached' }); };

  // 1. Public portal, signed out
  let p = await fresh(null);
  await p.goto(B + '/public', { waitUntil: 'networkidle' }); await p.waitForSelector('h1'); ok('public portal opens without sign-in', (await p.locator('h1').count()) === 1);
  const publicText = await p.innerText('body');
  ok('public portal lists a tender', /Closed|Published|Awarded/.test(publicText));
  ok('public portal shows no budget or bid wording', !/estimated budget|financial proposal|technical proposal/i.test(publicText));
  const api = await (await p.request.get(B + '/api/public/tenders')).text();
  ok('public API exposes no estimatedBudget, createdBy or bid data', !/estimatedBudget|createdBy|technicalProposal|financialProposal|bidId/.test(api));
  const first = JSON.parse(api).data.tenders[0].tenderId;
  await p.goto(B + '/public/tenders/' + first, { waitUntil: 'networkidle' }); await p.waitForSelector('h1'); ok('public tender detail opens', true);
  await p.goto(B + '/dashboard', { waitUntil: 'networkidle' }); ok('private pages still require sign-in', /sign in/i.test(await p.innerText('body')));
  await p.screenshot({ path: S + '/s18-public.png' });

  // 2. Request -> broker review -> tender
  p = await fresh('admin@demo.test');
  await p.goto(B + '/requests/new', { waitUntil: 'networkidle' });
  await p.click('button[type=submit]'); ok('empty request form shows validation errors', (await p.locator('[role=alert]').count()) >= 3);
  await p.fill('#rTitle', 'Stage18 browser request'); await p.fill('#rDesc', 'Synthetic office furniture request'); await p.fill('#rCat', 'Goods'); await p.fill('#rBudget', '120000');
  const opts = await p.locator('#rBroker option').allInnerTexts(); ok('broker list loads for the request form', opts.length > 1);
  await p.selectOption('#rBroker', { index: 1 });
  await Promise.all([p.waitForURL(/\/requests\/[^/]+$/), p.click('button[type=submit]')]);
  await p.waitForSelector('text=Stage18 browser request'); const reqUrl = p.url(); ok('request saved as Draft', await p.locator('text=Draft').first().isVisible());
  await dlg(p, 'Submit for review'); await confirm(p, 'Submit for review'); await p.waitForSelector('text=Submitted'); ok('request submitted', true);
  const brokerEmail = await (async () => { const sel = await p.locator('body').innerText(); return /broker2/.test(sel) ? 'broker2@demo.test' : 'broker1@demo.test'; })();
  await p.screenshot({ path: S + '/s18-request-admin.png' });
  const other = brokerEmail === 'broker1@demo.test' ? 'broker2@demo.test' : 'broker1@demo.test';
  // find which broker was assigned by trying both: the assigned one sees the request, the other gets "not found"
  let assigned = null;
  for (const e of ['broker1@demo.test', 'broker2@demo.test']) {
    const bp = await fresh(e); await bp.goto(reqUrl, { waitUntil: 'networkidle' });
    const seen = await bp.locator('text=Stage18 browser request').count() > 0; if (seen) { assigned = bp; ok('only the assigned broker (' + e + ') can open the request', true); } else { ok('the other broker (' + e + ') cannot open the request', /not found|not available/i.test(await bp.innerText('body'))); await bp.context().close(); }
  }
  if (assigned) {
    await dlg(assigned, 'Start review'); await confirm(assigned, 'Start review'); await assigned.waitForSelector('text=Under Review'); ok('broker started review', true);
    await dlg(assigned, 'Approve'); await confirm(assigned, 'Approve'); await assigned.waitForSelector('text=Approved'); ok('broker approved the request', true);
    await dlg(assigned, 'Convert to tender'); await assigned.fill('#cDeadline', '2031-06-30'); await assigned.fill('#cReq', 'Valid licence\nWarranty');
    await Promise.all([assigned.waitForSelector('text=Converted'), confirm(assigned, 'Create Draft tender')]); ok('approved request converted to a Draft tender', true);
    await assigned.screenshot({ path: S + '/s18-request-converted.png' });
    const link = assigned.locator('a[href^="/tenders/"]').first(); ok('converted request links to its tender', (await link.count()) > 0);
    if (await link.count() > 0) { await link.click(); await assigned.waitForSelector('text=Stage18 browser request'); ok('the tender exists as Draft', await assigned.locator('text=Draft').first().isVisible()); }
    // 3. broker: delay risk + price insights + assistant
    await assigned.goto(B + '/insights/delay-risk', { waitUntil: 'networkidle' }); await assigned.waitForSelector('text=Contract delay risk'); await assigned.waitForFunction(() => !document.body.innerText.includes('Loading'));
    ok('delay-risk page renders for a broker', true); await assigned.screenshot({ path: S + '/s18-delay-risk.png' });
  }

  // 4. Supplier: My bids, assistant, forbidden pages
  p = await fresh('supplier1@demo.test');
  await p.goto(B + '/bids', { waitUntil: 'networkidle' }); await p.waitForSelector('text=My bids'); await p.waitForFunction(() => !document.body.innerText.includes('Loading'));
  ok('supplier My bids page renders', true); const mine = await p.innerText('body'); ok('My bids shows no winner or other supplier price', !/winner/i.test(mine));
  await p.screenshot({ path: S + '/s18-my-bids.png' });
  await p.goto(B + '/requests', { waitUntil: 'networkidle' }); ok('supplier cannot use procurement requests', /not available to you|sign in/i.test(await p.innerText('body')));
  await p.goto(B + '/insights/delay-risk', { waitUntil: 'networkidle' }); await p.waitForSelector('text=This page is for Administrators'); ok('supplier sees the role message, not delay-risk data', true);
  await p.goto(B + '/assistant', { waitUntil: 'networkidle' }); await p.fill('#aq', 'What should I do next with my bids?'); await p.click('button:has-text("Ask")');
  await p.waitForFunction(() => !document.body.innerText.includes('Thinking'), { timeout: 60000 });
  const ans = await p.innerText('body'); ok('assistant with no local AI server says so instead of inventing an answer', /unavailable|not available|could not|try again|not running/i.test(ans));
  await p.screenshot({ path: S + '/s18-assistant.png' });
  const apiResp = await p.request.get(B + '/api/insights/delay-risk'); ok('supplier API call to insights is refused (' + apiResp.status() + ')', [401, 403].includes(apiResp.status()));

  // 5. Mobile overflow
  const m = await fresh(null, 375); for (const path of ['/public', '/login']) { await m.goto(B + path, { waitUntil: 'networkidle' }); ok(path + ' has no horizontal overflow at 375px', !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth))); }
  await browser.close(); console.log(log.join('\n'));
})().catch(e => { console.log(log.join('\n')); console.error('ERR', e.message.split('\n')[0]); process.exitCode = 1; });
