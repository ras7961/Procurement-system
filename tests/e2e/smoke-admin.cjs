/* eslint-disable -- manual browser smoke script, not part of the vitest suite */
const { chromium } = require('playwright'); const B='http://localhost:3999'; const log=[]; const ok=(n,c)=>{log.push((c?'PASS ':'FAIL ')+n); if(!c) process.exitCode=1;};
(async()=>{const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:1100,height:800}})).newPage();
const login=async(email)=>{await p.goto(B+'/login');await p.fill('#email',email);await p.fill('#password','SmokeTest-1234');await Promise.all([p.waitForURL(u=>!u.pathname.startsWith('/login')),p.click('button[type=submit]')]);};
await login('admin@smoke.test'); await p.waitForFunction(()=>!document.body.innerText.includes('Loading the dashboard'));
ok('admin nav shows Award authority',(await p.locator('nav[aria-label=Main] a',{hasText:'Award authority'}).count())===1);
await p.goto(B+'/authority'); await p.waitForSelector('text=Assign authority'); ok('authority page renders for admin',true);
await p.goto(B+'/awards'); await p.waitForSelector('text=No awards'); ok('awards list renders (empty state)',true);
await p.goto(B+'/contracts'); await p.waitForSelector('text=No contracts'); ok('contracts list renders (empty state)',true);
await p.goto(B+'/suppliers'); await p.waitForSelector('text=Smoke Ltd'); ok('admin sees suppliers',true);
await p.click('button:has-text("Sign out")'); await p.waitForURL(/\/login/);
await login('supplier@smoke.test'); await p.goto(B+'/authority'); await p.waitForSelector('text=not available to you'); ok('supplier is refused on /authority by the server',true);
await p.goto(B+'/awards'); await p.waitForFunction(()=>/not available|No awards/.test(document.body.innerText)); ok('supplier awards list handled (refused or empty)',true);
await b.close(); console.log(log.join('\n'));})().catch(e=>{console.log(log.join('\n'));console.error('ERR',e.message.split('\n')[0]);process.exitCode=1;});
