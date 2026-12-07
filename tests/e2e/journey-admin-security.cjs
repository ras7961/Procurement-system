/* eslint-disable -- manual browser verification script, not part of the vitest suite */
const S = process.env.SHOTS_DIR || '/tmp/shots101'; require('fs').mkdirSync(S, { recursive: true });
const { chromium } = require('playwright'); const B = 'http://localhost:3999';
const log = []; const ok = (n, c) => { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) process.exitCode = 1; };
const PE = 'pending' + Date.now() + '@smoke.test';
(async () => {
  await fetch(B + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ fullName: 'Pending Person', email: PE, password: 'SmokeTest-1234' }) });
  const b = await chromium.launch();
  const as = async (email, vp = { width: 1100, height: 900 }) => { const p = await (await b.newContext({ viewport: vp })).newPage(); await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'SmokeTest-1234'); await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/login')), p.click('button[type=submit]')]); return p; };
  let p = await as('admin@smoke.test');
  await p.waitForSelector('nav[aria-label=Main] a'); await p.waitForTimeout(500);
  ok('admin nav has Users', (await p.locator('nav[aria-label=Main] a', { hasText: 'Users' }).count()) === 1);
  await p.goto(B + '/users'); await p.waitForSelector('table'); await p.screenshot({ path: S + '/users.png', fullPage: true });
  ok('users list shows accounts, no password hash text', !/\$2[aby]\$|passwordHash/.test(await p.locator('body').innerText()));
  await p.selectOption('#ustatus', 'Pending'); await p.waitForSelector('td:has-text("' + PE + '")'); ok('status filter finds the pending account', true);
  const row = p.locator('tr', { hasText: PE }); await row.locator('button:has-text("Approve")').click(); await p.waitForSelector('[role=alertdialog]'); ok('approval asks for confirmation', true);
  await p.click('[role=alertdialog] button:has-text("Approve")'); await p.waitForFunction((e) => !document.body.innerText.includes(e), PE);
  ok('pending account approved (leaves the Pending filter)', true);
  await p.selectOption('#ustatus', ''); await p.fill('#usearch', 'admin@smoke.test'); await p.waitForSelector('td:has-text("admin@smoke.test")');
  ok('no status actions offered on Administrator accounts or own account', (await p.locator('tr', { hasText: 'admin@smoke.test' }).first().locator('button').count()) === 0); await p.fill('#usearch', '');
  await p.click('form[aria-label="Create account"] button[type=submit]'); await p.waitForSelector('text=Choose a role'); ok('create form validates empty input', true);
  await p.fill('#cfn', 'New Broker'); await p.fill('#cem', 'nb' + Date.now() + '@smoke.test'); await p.fill('#cpw', 'SmokeTest-1234'); await p.selectOption('#crl', 'Procurement Broker'); await p.click('form[aria-label="Create account"] button[type=submit]');
  await p.waitForSelector('text=Account created'); ok('account created by the Administrator', true);
  await p.goto(B + '/roles'); await p.waitForSelector('section[aria-label="Evaluation Committee"]'); ok('roles page is read-only (no edit controls)', (await p.locator('main button').count()) === 0); await p.close();
  // cross-role security: direct URLs and API calls
  for (const [who, email] of [['broker', 'broker@smoke.test'], ['supplier', 'supplier@smoke.test'], ['committee', 'committee@smoke.test']]) {
    p = await as(email);
    ok(`${who}: no Users link`, (await p.locator('nav[aria-label=Main] a', { hasText: 'Users' }).count()) === 0);
    await p.goto(B + '/users'); await p.waitForTimeout(2000); ok(`${who}: /users shows no accounts`, (await p.locator('table').count()) === 0);
    const codes = await p.evaluate(async () => { const r = []; for (const [m, u] of [['GET', '/api/users'], ['GET', '/api/roles'], ['PATCH', '/api/users/x/status'], ['GET', '/api/authority-assignments']]) { const x = await fetch(u, { method: m, headers: m === 'GET' ? {} : { 'content-type': 'application/json' }, body: m === 'GET' ? undefined : JSON.stringify({ status: 'Active' }) }); r.push(x.status); } return r; });
    ok(`${who}: user/role/authority APIs refuse (${codes.join(',')})`, codes.every(c => c === 401 || c === 403 || c === 404));
    await p.close();
  }
  p = await as('supplier@smoke.test'); const sc = await p.evaluate(async () => (await fetch('/api/contracts')).status); ok('supplier contract list API is scoped, not an error', sc === 200);
  const perf = await p.evaluate(async () => (await fetch('/api/awards')).status); ok('supplier awards API answers without leaking (200 scoped or 403)', perf === 200 || perf === 403); await p.close();
  { const lr = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ email: 'admin@smoke.test', password: 'SmokeTest-1234' }) }); const ck = lr.headers.get('set-cookie').split(';')[0];
    const r = await fetch(B + '/api/users', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: ck }, body: JSON.stringify({ fullName: 'X Y', email: 'evil@smoke.test', password: 'SmokeTest-1234', roleName: 'Supplier' }) });
    ok('state-changing call from a foreign origin is refused even with a valid admin session (' + r.status + ')', r.status === 403); }
  await b.close(); console.log(log.join('\n'));
})().catch(e => { console.log(log.join('\n')); console.error('ERR', e.message.split('\n')[0], (e.stack.match(/journey-admin-security.cjs:\d+/) || [''])[0]); process.exitCode = 1; });
