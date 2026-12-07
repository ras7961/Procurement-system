/* eslint-disable -- manual browser verification script, not part of the vitest suite */
// Stage 10.2: real-browser responsive check (Chromium) at 375 / 768 / 1280 px against the DEMO-mode server (npm run demo:start, port 3100)
// using the seeded demo accounts. Fails on horizontal page overflow or any visible element outside the viewport that is not inside a
// horizontally scrollable container. Also checks the navigation marks the current page and that a confirmation dialog fits.
// Usage: DEMO_SEED_PASSWORD=... node tests/e2e/responsive-demo.cjs
const S = process.env.SHOTS_DIR || '/tmp/shots102'; require('fs').mkdirSync(S, { recursive: true });
const { chromium } = require('playwright'); const B = process.env.DEMO_BASE || 'http://localhost:3100'; const PW = process.env.DEMO_SEED_PASSWORD;
const results = []; let bad = 0;
const probe = () => {
  const vw = document.documentElement.clientWidth; const off = [];
  const scrollable = (el) => { for (let n = el.parentElement; n; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if ((o === 'auto' || o === 'scroll') && n.scrollWidth > n.clientWidth - 1 || (o === 'auto' || o === 'scroll')) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue; const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 1 && !scrollable(el)) off.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}(${Math.round(r.right)}>${vw})`);
  }
  return { pageOverflow: document.documentElement.scrollWidth > vw + 1, scrollWidth: document.documentElement.scrollWidth, vw, off: [...new Set(off)].slice(0, 6), h1: !!document.querySelector('h1') };
};
(async () => {
  if (!PW) throw new Error('DEMO_SEED_PASSWORD is required');
  const b = await chromium.launch();
  const sessionFor = async (email) => { const r = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ email, password: PW }) }); return r.headers.get('set-cookie').split(';')[0]; };
  const api = async (ck, path) => (await (await fetch(B + path, { headers: { cookie: ck, origin: B } })).json()).data;
  const ck = await sessionFor('admin@demo.test');
  const tenders = (await api(ck, '/api/tenders')).tenders; const byTitle = (s) => tenders.find((t) => t.title.includes(s)).tenderId;
  const open = byTitle('Health Centre'), closed = byTitle('Rural Road'), eval5 = byTitle('Water Supply'), pending = byTitle('Library'), done = byTitle('District Office'), returned = byTitle('Ambulance');
  const contractId = (await api(ck, '/api/contracts')).contracts[0].contractId; const awardId = (await api(ck, '/api/awards')).awards[0].awardId;
  const plan = {
    anon: [null, ['/login', '/register']],
    'admin@demo.test': ['Administrator', ['/dashboard', '/tenders', `/tenders/${done}`, '/users', '/roles', '/reports', '/notifications', '/awards', `/awards/${awardId}`, '/authority', `/tenders/${eval5}/committee`]],
    'broker1@demo.test': ['Procurement Broker', ['/dashboard', '/tenders', '/tenders/new', `/tenders/${open}`, `/tenders/${open}/bids`, '/suppliers', '/contracts', `/contracts/${contractId}`, '/reports', '/notifications']],
    'supplier2@demo.test': ['Supplier', ['/dashboard', '/tenders', `/tenders/${open}`, `/tenders/${open}/bid`, '/bids', '/suppliers/me', '/notifications']],
    'committee1@demo.test': ['Evaluation Committee', ['/dashboard', '/tenders', `/tenders/${eval5}`, `/tenders/${eval5}/committee`, `/tenders/${eval5}/evaluation`, `/tenders/${pending}/evaluation`, `/tenders/${returned}`, '/notifications']],
  };
  for (const w of [375, 768, 1280]) {
    for (const [email, [role, pages]] of Object.entries(plan)) {
      const ctx = await b.newContext({ viewport: { width: w, height: 800 } }); const p = await ctx.newPage();
      if (email !== 'anon') { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', PW); await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type=submit]')]); }
      for (const path of pages) {
        await p.goto(B + path); await p.waitForSelector('h1', { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(1500);
        const r = await p.evaluate(probe); const pass = !r.pageOverflow && r.off.length === 0 && r.h1;
        if (!pass) bad++; results.push(`${pass ? 'PASS' : 'FAIL'} ${w}px ${role || 'anon'} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} ${pass ? '' : JSON.stringify(r)}`);
        if (w === 375 && ['/dashboard', '/tenders', '/users', '/login'].includes(path)) await p.screenshot({ path: `${S}/${w}-${(role || 'anon').replace(/ /g, '')}-${path.replace(/\//g, '_')}.png`, fullPage: true });
      }
      if (role) { // the navigation marks the current page
        await p.goto(B + '/tenders'); await p.waitForSelector('h1'); await p.waitForSelector('[aria-current="page"]', { timeout: 8000 }).catch(() => {}); const cur = await p.$$eval('nav [aria-current="page"], header [aria-current="page"]', (els) => els.length);
        const ok = cur === 1; if (!ok) bad++; results.push(`${ok ? 'PASS' : 'FAIL'} ${w}px ${role} nav marks exactly one current page (${cur})`);
      }
      if (role === 'Administrator' && w) { // dialog fit: open a confirmation from the users page
        await p.goto(B + '/users'); await p.waitForSelector('table'); const btn = await p.$('button:has-text("Suspend"), button:has-text("Deactivate"), button:has-text("Approve")');
        if (btn) { await btn.click(); await p.waitForSelector('[role=alertdialog]', { timeout: 5000 }).catch(() => {});
          const d = await p.evaluate(() => { const e = document.querySelector('[role=alertdialog]'); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, vw: innerWidth }; });
          const fits = d && d.l >= -1 && d.r <= d.vw + 1 && d.t >= -1; if (!fits) bad++; results.push(`${fits ? 'PASS' : 'FAIL'} ${w}px dialog fits viewport ${JSON.stringify(d)}`);
          if (w === 375) await p.screenshot({ path: `${S}/375-dialog.png` }); }
      }
      await ctx.close();
    }
  }
  await b.close(); console.log(results.join('\n')); console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
})();
