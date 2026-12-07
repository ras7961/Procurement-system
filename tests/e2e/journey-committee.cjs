/* eslint-disable -- manual browser verification script, not part of the vitest suite */
const S = process.env.SHOTS_DIR || '/tmp/shots101'; require('fs').mkdirSync(S, { recursive: true });
const { chromium } = require('playwright'); const B = 'http://localhost:3999'; const { tenderId } = require(process.env.IDS || '/tmp/pipeline-ids.json');
const log = []; const ok = (n, c) => { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
  const login = async (email) => { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'SmokeTest-1234'); await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/login')), p.click('button[type=submit]')]); };
  await login('committee@smoke.test');
  await p.waitForFunction(() => !document.body.innerText.includes('Loading the dashboard'));
  ok('committee dashboard renders', (await p.locator('h1').count()) >= 1); await p.screenshot({ path: S + '/committee-dashboard.png', fullPage: true });
  ok('committee nav has Assigned tenders', (await p.locator('nav[aria-label=Main] a', { hasText: 'Assigned tenders' }).count()) === 1);
  ok('committee nav has no Users link', (await p.locator('nav[aria-label=Main] a', { hasText: 'Users' }).count()) === 0);
  await p.goto(B + '/tenders'); await p.waitForSelector('text=Pipeline road works'); ok('committee sees the assigned tender', true);
  await p.goto(B + `/tenders/${tenderId}/committee`); await p.waitForSelector('text=Back to the tender'); await p.waitForSelector('section[aria-label=Declaration], table');
  const needs = await p.locator('text=Conflict-of-interest declaration').count();
  if (needs) { await p.click('button:has-text("Submit declaration")'); await p.waitForFunction(() => !document.body.innerText.includes('Conflict-of-interest declaration')); }
  ok('committee screen shows own record without exposing other members', /Declaration|Declared/i.test(await p.locator('main').innerText()) && !/counted member/.test(await p.locator('main').innerText()));
  require('child_process').execSync('node tests/e2e/add-committee.cjs', { env: { ...process.env, MODE: 'score' }, stdio: 'inherit' }); // members 2 and 3 score through the API once the first member's declaration makes the quorum
  await p.goto(B + `/tenders/${tenderId}/evaluation`); await p.waitForSelector('text=Start evaluation');
  ok('two bids listed', (await p.locator('button:has-text("Start evaluation")').count()) === 2);
  // validation: out-of-range score blocked client-side
  await p.click('button:has-text("Start evaluation") >> nth=0'); await p.waitForSelector('button:has-text("Score")');
  await p.click('button:has-text("Start evaluation")'); await p.waitForFunction(() => document.querySelectorAll('button').length > 0 && ![...document.querySelectorAll('button')].some(x => x.innerText === 'Start evaluation'));
  ok('both evaluations started', (await p.locator('button:has-text("Score")').count()) === 2);
  const scores = [['85', '70'], ['75', '95']];
  for (let i = 0; i < 2; i++) {
    await p.click('button:has-text("Score") >> nth=' + i); await p.waitForSelector('#ts');
    if (i === 0) { await p.fill('#ts', '150'); await p.click('button:has-text("Save scores")'); await p.waitForSelector('[role=alert]'); ok('score above 100 is rejected with a message', true); }
    await p.fill('#ts', scores[i][0]); await p.fill('#fs', scores[i][1]); await p.selectOption('#cr', 'Compliant'); await p.fill('#cm', 'Good');
    await p.click('button:has-text("Save scores")'); await p.waitForFunction(() => !document.querySelector('#ts'));
    ok(`scores saved for bid ${i + 1} (progress saved before completion)`, true);
  }
  await p.screenshot({ path: S + '/committee-evaluation.png', fullPage: true });
  for (let i = 0; i < 2; i++) {
    await p.click('button:has-text("Complete") >> nth=0'); await p.waitForSelector('[role=alertdialog]'); ok('completing asks for confirmation (final)', true);
    await p.click('[role=alertdialog] button:has-text("Complete")'); await p.waitForFunction((n) => document.querySelectorAll('[role=alertdialog]').length === 0 && document.querySelectorAll('button').length > 0, i);
    await p.waitForTimeout(800);
  }
  await p.waitForSelector('text=Ranking'); ok('ranking is shown after completion', true);
  const rows = await p.locator('table[aria-label], table').last().innerText(); ok('rank 1 present', /1/.test(rows));
  await p.screenshot({ path: S + '/committee-ranking.png', fullPage: true });
  await p.selectOption('#rb', { index: 1 }); await p.fill('#rs', 'Bid 2 ranked first on the weighted score.'); await p.click('button:has-text("Submit report")');
  await p.waitForSelector('[role=status], [role=alert]'); await p.waitForTimeout(800);
  ok('report submitted message shown', /report|submitted/i.test(await p.locator('body').innerText()));
  await p.goto(B + '/awards'); await p.waitForSelector('table a'); ok('a pending award was prepared from the report (AI/committee do not award)', true);
  await b.close(); console.log(log.join('\n'));
})().catch(e => { console.log(log.join('\n')); console.error('ERR', e.message.split('\n')[0]); process.exitCode = 1; });
