/* eslint-disable -- manual browser verification script, not part of the vitest suite */
const S = process.env.SHOTS_DIR || '/tmp/shots101'; require('fs').mkdirSync(S, { recursive: true });
const { chromium } = require('playwright'); const B = 'http://localhost:3999'; const { tenderId } = require(process.env.IDS || '/tmp/pipeline-ids.json');
const log = []; const ok = (n, c) => { log.push((c ? 'PASS ' : 'FAIL ') + n); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const as = async (email) => { const p = await (await b.newContext({ viewport: { width: 1100, height: 900 } })).newPage(); await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'SmokeTest-1234'); await Promise.all([p.waitForURL(u => !u.pathname.startsWith('/login')), p.click('button[type=submit]')]); return p; };
  const text = (p) => p.locator('main').innerText();
  // --- committee and a non-authorised user cannot decide
  let p = await as('committee@smoke.test'); await p.goto(B + '/awards'); await p.waitForSelector('table a'); await p.click('table a >> nth=0'); await p.waitForSelector('h1');
  ok('committee sees award but no decision buttons', (await p.locator('button:has-text("Approve award")').count()) === 0);
  await p.close();
  p = await as('supplier@smoke.test'); await p.goto(B + '/awards'); await p.waitForTimeout(2000); ok('supplier has no awards list entries', (await p.locator('table a').count()) === 0); await p.close();
  // --- authorised approver decides
  p = await as('broker@smoke.test'); await p.goto(B + '/awards'); await p.waitForSelector('table a'); await p.click('table a >> nth=0');
  await p.waitForSelector('button:has-text("Approve award")'); await p.screenshot({ path: S + '/award-detail.png', fullPage: true });
  ok('authorised approver sees approve / reject / return', (await p.locator('button:has-text("Reject award")').count()) === 1 && (await p.locator('button:has-text("Return for reevaluation")').count()) === 1);
  ok('decision buttons are disabled until a justification is entered', await p.locator('button:has-text("Approve award")').isDisabled());
  await p.fill('#justification', 'Highest ranked qualified bid; within budget.'); await p.click('button:has-text("Approve award")'); await p.waitForSelector('[role=alertdialog]'); await p.screenshot({ path: S + '/award-confirm.png' });
  await p.click('[role=alertdialog] button:has-text("Approve award")');
  await p.waitForSelector('text=Approved'); ok('award approved by a human with justification', true);
  ok('decision history shows the decision', /Highest ranked qualified bid/.test(await text(p)));
  await p.close();
  // --- broker creates the contract from the approved award
  p = await as('broker@smoke.test'); await p.goto(B + '/awards'); await p.waitForSelector('table a'); await p.click('table a >> nth=0'); await p.waitForSelector('text=Create the contract from this award');
  await p.click('a:has-text("Create the contract")'); await p.waitForSelector('#contractTitle');
  await p.click('button:has-text("Create contract")'); await p.waitForSelector('[id$="-error"], [role=alert]'); ok('empty contract form shows validation errors', true);
  await p.fill('#contractTitle', 'Road works contract'); await p.fill('#contractDescription', 'Construction of the road'); await p.fill('#contractAmount', '400000'); await p.fill('#startDate', '2031-07-01'); await p.fill('#endDate', '2032-07-01'); await p.fill('#termsAndConditions', 'Standard terms apply to this contract in full.');
  await Promise.all([p.waitForURL(/\/contracts\/[^/]+$/), p.click('button:has-text("Create contract")')]); await p.waitForSelector('text=Draft'); ok('contract created as Draft from the approved award', true);
  await p.click('button:has-text("Activate")'); await p.waitForSelector('[role=alertdialog]'); await p.click('[role=alertdialog] button:has-text("Activate")'); await p.waitForSelector('text=Active'); ok('contract activated (confirmation first)', true);
  // milestone
  await p.fill('#msName', 'Foundation'); await p.fill('#msDesc', 'Lay the foundation'); await p.fill('#msDue', '2031-12-01'); await p.fill('#msPay', '100000'); await p.click('button:has-text("Add milestone")'); await p.waitForSelector('td:has-text("Foundation")'); ok('milestone added', true);
  // amendments
  await p.waitForSelector('text=No amendments recorded'); ok('amendment history starts empty', true);
  await p.click('button:has-text("Record amendment")'); await p.waitForSelector('text=Change at least one'); ok('amendment needs a change (client validation)', true);
  await p.fill('#amReason', 'Scope increase approved by both parties'); await p.fill('#amDate', '2031-09-01'); await p.fill('#amAmount', '420000');
  await p.click('button:has-text("Record amendment")'); await p.waitForSelector('td:has-text("Scope increase")'); ok('amendment recorded and shown in history with before/after', /contractAmount/.test(await p.locator('table').filter({ hasText: 'Scope increase' }).innerText()));
  await p.screenshot({ path: S + '/contract-amendments.png', fullPage: true });
  // performance
  await p.click('button:has-text("New performance record")'); await p.fill('#pf-deliveryScore', '120'); await p.click('button:has-text("Save record")'); await p.waitForSelector('text=Enter a score from 0 to 100'); ok('performance score above 100 rejected', true);
  await p.fill('#pf-deliveryScore', '80'); await p.fill('#pf-qualityScore', '70'); await p.fill('#pf-complianceScore', '90'); await p.fill('#pf-communicationScore', '60'); await p.fill('#pfComments', 'Solid start');
  await p.click('button:has-text("Save record")'); await p.waitForSelector('table:has-text("In Progress") >> text=80'); ok('performance record saved as a draft', true);
  await p.click('table:has-text("Delivery") >> button:has-text("Complete")'); await p.waitForSelector('[role=alertdialog]'); await p.click('[role=alertdialog] button:has-text("Complete")');
  await p.waitForFunction(() => [...document.querySelectorAll('table')].some(t => t.innerText.includes('Overall') && t.innerText.includes('Completed') && t.innerText.includes('75'))); ok('performance record completed with computed overall score (75 = mean of 80,70,90,60)', true);
  await p.screenshot({ path: S + '/contract-performance.png', fullPage: true });
  await p.close();
  // supplier sees contract but no staff-only panels
  p = await as('supplier2@smoke.test'); await p.goto(B + '/contracts'); await p.waitForSelector('table a'); await p.click('table a >> nth=0'); await p.waitForSelector('text=Milestones');
  ok('supplier sees contract without performance panel or amendment form', (await p.locator('text=Supplier performance').count()) === 0 && (await p.locator('button:has-text("Record amendment")').count()) === 0); await p.close();
  await b.close(); console.log(log.join('\n'));
})().catch(e => { console.log(log.join('\n')); console.error('ERR', e.message.split('\n')[0], (e.stack.match(/journey-award-contract.cjs:\d+/) || [''])[0]); process.exitCode = 1; });
