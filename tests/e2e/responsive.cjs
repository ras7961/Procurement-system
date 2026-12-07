/* eslint-disable -- manual browser verification script, not part of the vitest suite */
// Real-browser responsive check (Chromium) at 375 / 768 / 1280 px. Fails on horizontal page overflow or any visible element that
// pokes outside the viewport without sitting inside a horizontally scrollable container. Also checks that a confirmation dialog fits.
const S = process.env.SHOTS_DIR || '/tmp/shots101/resp'; require('fs').mkdirSync(S, { recursive: true });
const { chromium } = require('playwright'); const B = 'http://localhost:3999'; const { tenderId } = require('/tmp/pipeline-ids.json'); const PW = 'SmokeTest-1234';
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
  const b = await chromium.launch();
  const sessionFor = async (email) => { const r = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ email, password: PW }) }); return r.headers.get('set-cookie').split(';')[0]; };
  const api = async (ck, m, path, body) => { const r = await fetch(B + path, { method: m, headers: { 'content-type': 'application/json', origin: B, cookie: ck }, body: body ? JSON.stringify(body) : undefined }); return (await r.json()).data; };
  const brokerCk = await sessionFor('broker@smoke.test');
  const open = await api(brokerCk, 'POST', '/api/tenders', { title: 'Open tender for bidding', description: 'Supply of goods', category: 'Goods', estimatedBudget: 1000, submissionDeadline: '2031-06-01T10:00:00.000Z', requirements: ['Licence'], evaluationCriteria: ['Price'] });
  const openId = (open.tender || open).tenderId; await api(brokerCk, 'POST', `/api/tenders/${openId}/publish`, {});
  const contracts = await api(brokerCk, 'GET', '/api/contracts'); const contractId = contracts.contracts[0].contractId;
  const awards = await api(brokerCk, 'GET', '/api/awards'); const awardId = awards.awards[0].awardId;
  const plan = {
    anon: [null, ['/login', '/register']],
    'admin@smoke.test': ['Administrator', ['/dashboard', '/tenders', `/tenders/${tenderId}`, '/users', '/roles', '/reports', '/notifications', '/awards', `/awards/${awardId}`, '/authority']],
    'broker@smoke.test': ['Procurement Broker', ['/dashboard', '/tenders', '/tenders/new', `/tenders/${tenderId}`, `/tenders/${tenderId}/bids`, '/suppliers', '/contracts', `/contracts/${contractId}`, `/awards/${awardId}`]],
    'supplier2@smoke.test': ['Supplier', ['/dashboard', '/tenders', `/tenders/${openId}`, `/tenders/${openId}/bid`, '/bids', '/contracts', `/contracts/${contractId}`, '/suppliers/me', '/notifications']],
    'committee@smoke.test': ['Evaluation Committee', ['/dashboard', '/tenders', `/tenders/${tenderId}`, `/tenders/${tenderId}/committee`, `/tenders/${tenderId}/evaluation`, `/tenders/${tenderId}/analysis`, '/awards', `/awards/${awardId}`, '/reports']],
  };
  for (const w of [375, 768, 1280]) {
    for (const [email, [role, pages]] of Object.entries(plan)) {
      const ctx = await b.newContext({ viewport: { width: w, height: 800 } }); const p = await ctx.newPage();
      if (email !== 'anon') { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', PW); await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/login')), p.click('button[type=submit]')]); }
      for (const path of pages) {
        await p.goto(B + path); await p.waitForSelector('h1', { timeout: 15000 }).catch(() => {}); await p.waitForTimeout(1500);
        const r = await p.evaluate(probe); const pass = !r.pageOverflow && r.off.length === 0 && r.h1;
        if (!pass) bad++; results.push(`${pass ? 'PASS' : 'FAIL'} ${w}px ${role || 'anon'} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} ${pass ? '' : JSON.stringify(r)}`);
        if (w === 375 && ['/dashboard', '/tenders', `/tenders/${tenderId}/evaluation`, `/contracts/${contractId}`, '/users', '/login'].includes(path)) await p.screenshot({ path: `${S}/${w}-${(role || 'anon').replace(/ /g, '')}-${path.replace(/[^a-z]/gi, '_')}.png`, fullPage: true });
      }
      if (role === 'Procurement Broker') { // dialog fit: open a confirmation on the active contract
        await p.goto(B + `/contracts/${contractId}`); await p.waitForSelector('button:has-text("Suspend")'); await p.click('button:has-text("Suspend")'); await p.waitForSelector('[role=alertdialog]');
        const d = await p.evaluate(() => { const r = document.querySelector('[role=alertdialog]').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight }; });
        const fits = d.l >= -1 && d.r <= d.vw + 1 && d.t >= -1; if (!fits) bad++; results.push(`${fits ? 'PASS' : 'FAIL'} ${w}px dialog fits viewport ${JSON.stringify(d)}`);
        if (w === 375) await p.screenshot({ path: `${S}/375-dialog.png` });
      }
      await ctx.close();
    }
  }
  await b.close(); console.log(results.join('\n')); console.log(`SUMMARY ${results.length - bad}/${results.length} pass`); process.exitCode = bad ? 1 : 0;
})().catch(e => { console.log(results.join('\n')); console.error('ERR', e.message.split('\n')[0]); process.exitCode = 1; });
