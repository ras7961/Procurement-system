/* eslint-disable -- manual browser verification script, not part of the vitest suite */
const S = process.env.SHOTS_DIR || '/tmp/shots101'; require('fs').mkdirSync(S, { recursive: true });
const { chromium } = require('playwright'); const B = 'http://localhost:3999'; const { tenderId } = require(process.env.IDS || '/tmp/pipeline-ids2.json');
const log = []; const ok = (n, c) => { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const as = async (email) => { const p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage(); await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'SmokeTest-1234'); await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/login')), p.click('button[type=submit]')]); return p; };
  const awardId = async (p) => p.evaluate(async (t) => (await (await fetch('/api/awards?tenderId=' + t)).json()).data.awards[0].awardId, tenderId);
  let p = await as('approver@smoke.test'); const id = await awardId(p);
  await p.goto(B + '/awards/' + id); await p.waitForSelector('#justification');
  ok('no reevaluation start action for the approver', (await p.locator('button:has-text("Start reevaluation")').count()) === 0);
  await p.fill('#justification', 'Scoring of the technical proposals needs a second look.'); await p.click('button:has-text("Return for reevaluation")'); await p.waitForSelector('[role=alertdialog]');
  await p.click('[role=alertdialog] button:has-text("Return for reevaluation")'); await p.waitForFunction(() => /returned/i.test(document.querySelector('main').innerText) && !document.querySelector('#justification'));
  ok('award returned for reevaluation by a human decision', true); await p.close();
  p = await as('broker@smoke.test'); await p.goto(B + '/awards/' + id); await p.waitForSelector('text=Reevaluation'); ok('broker cannot start a reevaluation (no action shown)', (await p.locator('button:has-text("Start reevaluation")').count()) === 0); await p.close();
  p = await as('committee@smoke.test'); await p.goto(B + '/awards/' + id); await p.waitForSelector('button:has-text("Start reevaluation")');
  await p.screenshot({ path: S + '/reevaluation-before.png', fullPage: true });
  await p.click('button:has-text("Start reevaluation")'); await p.waitForSelector('[role=alertdialog]'); await p.click('[role=alertdialog] button:has-text("Start reevaluation")');
  await p.waitForSelector('table:has-text("Round")'); ok('reevaluation started and listed with round and status', true);
  ok('earlier report remains on record (report versions table)', (await p.locator('table:has-text("Version")').count()) >= 1);
  await p.screenshot({ path: S + '/reevaluation-after.png', fullPage: true });
  await p.goto(B + `/tenders/${tenderId}/evaluation`); await p.waitForTimeout(2500); ok('evaluation screen still loads after reevaluation starts', (await p.locator('h1').count()) >= 1);
  await p.screenshot({ path: S + '/reevaluation-evaluation.png', fullPage: true });
  await p.close(); p = await as('supplier@smoke.test'); await p.goto(B + '/awards/' + id); await p.waitForTimeout(2000); ok('supplier cannot see reevaluation panel', (await p.locator('text=Start reevaluation').count()) === 0); await p.close();
  await b.close(); console.log(log.join('\n'));
})().catch(e => { console.log(log.join('\n')); console.error('ERR', e.message.split('\n')[0], (e.stack.match(/journey-reevaluation.cjs:\d+/) || [''])[0]); process.exitCode = 1; });
