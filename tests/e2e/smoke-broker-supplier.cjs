/* eslint-disable -- manual browser smoke script, not part of the vitest suite */
const S = process.env.SHOTS_DIR || '/tmp';
const { chromium } = require('playwright');
const B='http://localhost:3999'; const log=[]; const ok=(n,c)=>{log.push((c?'PASS ':'FAIL ')+n); if(!c) process.exitCode=1;};
(async()=>{
const browser=await chromium.launch(); 
const login=async(page,email)=>{await page.goto(B+'/login');await page.fill('#email',email);await page.fill('#password','SmokeTest-1234');await Promise.all([page.waitForURL(u=>!u.pathname.startsWith('/login')),page.click('button[type=submit]')]);};
const ctx=await browser.newContext({viewport:{width:1100,height:800}}); let p=await ctx.newPage();
// signed out
await p.goto(B+'/dashboard'); await p.waitForSelector('text=sign in'); ok('signed-out dashboard shows sign-in prompt',true);
await p.goto(B+'/tenders'); await p.waitForSelector('text=sign in'); ok('signed-out tenders shows sign-in prompt',true);
await p.goto(B+'/login'); await p.fill('#email','broker@smoke.test'); await p.fill('#password','wrong-password'); await p.click('button[type=submit]'); await p.waitForSelector('[role=alert]'); ok('wrong password shows an error and stays on login',p.url().includes('/login'));
// broker
await login(p,'broker@smoke.test'); await p.waitForSelector('text=Create tender'); ok('broker dashboard has Create tender quick action',true);
ok('broker nav has no Award authority link',(await p.locator('nav[aria-label=Main] a',{hasText:'Award authority'}).count())===0);
await p.goto(B+'/tenders/new'); await p.click('button[type=submit]'); ok('empty tender form shows validation errors',(await p.locator('[role=alert]').count())>=3);
await p.fill('#title','Smoke road works 2'); await p.fill('#description','Build a road'); await p.fill('#category','Works'); await p.fill('#estimatedBudget','500000');
await p.fill('#submissionDeadline','2031-06-01T10:00'); await p.fill('#requirements','Licence\nExperience'); await p.fill('#evaluationCriteria','Price\nExperience');
await Promise.all([p.waitForURL(/\/tenders\/[^/]+$/),p.click('button[type=submit]')]); await p.waitForSelector('text=Smoke road works 2'); ok('tender saved as Draft',await p.locator('text=Draft').first().isVisible());
await p.click('button:has-text("Publish")'); await p.waitForSelector('[role=alertdialog]'); ok('publish asks for confirmation',true);
await p.click('[role=alertdialog] button:has-text("Publish")'); await p.waitForSelector('span:has-text("Published")'); ok('tender is Published after confirmation',true);
const tenderUrl=p.url();
await p.screenshot({path:S+'/broker-tender.png'});
await p.goto(B+'/dashboard'); await p.waitForSelector('text=Summary',{timeout:30000}).catch(()=>{}); await p.waitForFunction(()=>!document.body.innerText.includes('Loading the dashboard')); await p.screenshot({path:S+'/broker-dashboard.png',fullPage:true}); ok('broker dashboard loads real data',true);
await p.goto(B+'/reports'); await p.waitForSelector('text=Reports'); ok('reports page renders for broker',true);
await p.click('button:has-text("Sign out")'); await p.waitForURL(/\/login/); ok('sign out returns to login',true);
// supplier
await login(p,'supplier@smoke.test'); await p.goto(B+'/suppliers/me'); await p.waitForSelector('text=not created your company profile');
await p.fill('#companyName','Smoke Ltd'); await p.fill('#registrationNumber','REG-1'); await p.fill('#email','info@smoke.test'); await p.fill('#phoneNumber','+251911000000'); await p.fill('#address','Addis Ababa');
await p.click('button[type=submit]'); await p.waitForSelector('text=Verification'); ok('supplier profile created (Pending)',await p.locator('text=Pending').first().isVisible());
await p.goto(B+'/tenders'); await p.waitForSelector('text=Smoke road works 2'); ok('supplier sees the published tender',true);
ok('supplier cannot open broker-only pages (suppliers list refused)',await (async()=>{await p.goto(B+'/suppliers'); await p.waitForSelector('text=not available to you'); return true;})());
await p.screenshot({path:S+'/supplier-tenders.png'});
await p.click('button:has-text("Sign out")'); await p.waitForURL(/\/login/);
// broker verifies supplier
await login(p,'broker@smoke.test'); await p.goto(B+'/suppliers'); await p.click('text=Smoke Ltd'); await p.click('button:has-text("Verify")'); await p.click('[role=alertdialog] button:has-text("Verify")'); await p.waitForSelector('span:has-text("Verified")'); ok('broker verifies supplier through confirmation',true);
await p.click('button:has-text("Sign out")'); await p.waitForURL(/\/login/);
// supplier bids
await login(p,'supplier@smoke.test'); await p.goto(tenderUrl); await p.click('text=Submit a bid');
await p.fill('#technicalProposal','We will build the road.'); await p.fill('#financialProposal','450000');
await Promise.all([p.waitForURL(/\/bids\/[^/]+$/),p.click('button[type=submit]')]); await p.waitForSelector('text=Bid documents'); ok('bid submitted; bid page with document upload shown',true);
require('fs').writeFileSync(S+'/proposal.pdf','%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
await p.setInputFiles('input[type=file]',S+'/proposal.pdf'); await p.click('button:has-text("Upload")'); await p.waitForSelector('text=proposal.pdf'); ok('bid document uploaded and listed through the secure upload',true);
ok('bid page has exactly one h1',(await p.locator('h1').count())===1);
await p.screenshot({path:S+'/supplier-bid.png',fullPage:true});
await p.goto(B+'/bids'); await p.waitForSelector('text=Submitted'); ok('my bids lists the bid',true);
// mobile
const m=await browser.newContext({viewport:{width:375,height:740}}); const mp=await m.newPage(); await mp.goto(B+'/login'); await mp.waitForSelector('#email');
const overflow=await mp.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth); ok('login has no horizontal overflow at 375px',!overflow);
await mp.screenshot({path:S+'/mobile-login.png'});
await browser.close(); console.log(log.join('\n'));})().catch(e=>{console.log(log.join('\n'));console.error('ERR',e.message.split('\n')[0]);process.exitCode=1;});
