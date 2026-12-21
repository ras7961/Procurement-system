/* eslint-disable -- manual browser check for Stage 23 (scratch demo database only), not part of the vitest suite.
 * Drives the RUNNING demo app with Playwright as broker1. Env: DEMO_SEED_PASSWORD, optional SHOTS (screenshot folder, default /tmp). Needs the app on http://localhost:3100 and a llama-server. */
const { chromium } = require('playwright');
const B = 'http://localhost:3100', PW = process.env.DEMO_SEED_PASSWORD; const out = []; const ok = (n, c, x = '') => { out.push(c); console.log((c ? 'PASS ' : 'FAIL ') + n + (x ? ' - ' + x : '')); };
(async () => {
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }); const page = await ctx.newPage();
  const bodies = []; page.on('request', r => { if (r.url().endsWith('/api/assistant') && r.method() === 'POST') bodies.push(JSON.parse(r.postData())); });
  await page.goto(B + '/login'); await page.fill('input[type=email]', 'broker1@demo.test'); await page.fill('input[type=password]', PW); await page.click('button[type=submit]'); await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto(B + '/assistant'); await page.waitForSelector('.chat');
  await page.waitForSelector('.chat-chip');
  ok('empty state shows role-specific starters', (await page.locator('.chat-chip').count()) === 3);
  ok('New chat disabled when empty', await page.getByRole('button', { name: 'New chat' }).isDisabled());
  await page.screenshot({ path: (process.env.SHOTS || '/tmp') + '/s23-1-empty.png' });
  await page.locator('.chat-chip').first().click();
  await page.waitForSelector('.chat-msg-assistant:not(:has(.chat-typing))', { timeout: 30000 });
  ok('first question: user bubble then assistant bubble', (await page.locator('.chat-msg-user').count()) === 1 && (await page.locator('.chat-msg-assistant').count()) === 1);
  ok('first request had empty history', bodies[0].history.length === 0, JSON.stringify(bodies[0]).slice(0, 80));
  // follow-up with Enter
  await page.fill('#chat-input', 'And what about the second step?'); await page.press('#chat-input', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('.chat-msg-assistant').length === 2, null, { timeout: 30000 });
  ok('follow-up sent with Enter, history = previous question + answer', bodies[1].history.length === 2 && bodies[1].history[0].role === 'user' && bodies[1].history[1].role === 'assistant');
  // Shift+Enter makes a newline, does not send
  await page.fill('#chat-input', 'line one'); await page.press('#chat-input', 'Shift+Enter'); await page.keyboard.type('line two');
  ok('Shift+Enter adds a line, nothing sent', bodies.length === 2 && (await page.inputValue('#chat-input')) === 'line one\nline two');
  await page.fill('#chat-input', 'x'); await page.press('#chat-input', 'Enter');
  ok('too-short question shows an inline problem and is not sent', (await page.locator('.chat-problem').count()) === 1 && bodies.length === 2);
  await page.screenshot({ path: (process.env.SHOTS || '/tmp') + '/s23-2-conversation.png' });
  // failure + retry: break the next request, then let it through
  let failNext = true; await page.route('**/api/assistant', route => { if (failNext) { failNext = false; route.abort(); } else route.continue(); });
  await page.fill('#chat-input', 'Third question please'); await page.press('#chat-input', 'Enter');
  await page.waitForSelector('.chat-msg-failed', { timeout: 15000 });
  ok('network failure shows an error bubble with Try again', (await page.locator('.chat-retry').count()) === 1);
  await page.screenshot({ path: (process.env.SHOTS || '/tmp') + '/s23-3-error.png' });
  await page.click('.chat-retry');
  await page.waitForFunction(() => document.querySelectorAll('.chat-msg-failed').length === 0 && document.querySelectorAll('.chat-msg-assistant').length === 3, null, { timeout: 30000 });
  const last = bodies[bodies.length - 1];
  ok('retry re-asks the same question once, error not in history', last.question === 'Third question please' && last.history.length === 4 && !JSON.stringify(last.history).includes('could not be reached'), 'user bubbles=' + await page.locator('.chat-msg-user').count());
  ok('conversation shows 3 questions and 3 answers, no duplicate', (await page.locator('.chat-msg-user').count()) === 3 && (await page.locator('.chat-msg-assistant').count()) === 3);
  // history capped at 6
  for (const q of ['Fourth one', 'Fifth one']) { await page.fill('#chat-input', q); await page.press('#chat-input', 'Enter'); await page.waitForFunction(n => document.querySelectorAll('.chat-msg-assistant').length === n, q === 'Fourth one' ? 4 : 5, { timeout: 30000 }); }
  ok('history capped at 6 messages', bodies[bodies.length - 1].history.length === 6);
  ok('the screen tells the user older messages are no longer read', (await page.locator('.chat-limit').count()) === 1, await page.locator('.chat-limit').innerText().catch(() => ''));
  // New chat
  await page.getByRole('button', { name: 'New chat' }).click();
  ok('New chat clears the conversation', (await page.locator('.chat-msg').count()) === 0 && (await page.locator('.chat-chip').count()) === 3);
  await page.fill('#chat-input', 'Fresh start question'); await page.press('#chat-input', 'Enter'); await page.waitForSelector('.chat-msg-assistant', { timeout: 30000 });
  ok('first message after New chat has no history', bodies[bodies.length - 1].history.length === 0);
  const storedChats = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('procurement.assistant.chat.v1:')));
  ok('conversation is stored in localStorage for this page', storedChats.length === 1 && storedChats[0][0].includes(':page:') && storedChats[0][1].includes('Fresh start question'));
  await page.reload(); await page.waitForSelector('.chat-msg-assistant');
  ok('conversation survives a page reload', (await page.locator('.chat-msg-user').count()) === 1 && (await page.locator('.chat-msg-assistant').count()) === 1);
  // mobile
  await page.setViewportSize({ width: 375, height: 700 }); await page.waitForTimeout(300);
  ok('mobile: no horizontal scroll', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok('mobile: composer visible', await page.locator('#chat-input').isVisible());
  await page.screenshot({ path: (process.env.SHOTS || '/tmp') + '/s23-4-mobile.png' });
  await browser.close(); console.log(out.every(Boolean) ? 'ALL PASS ' + out.length : 'FAILURES'); process.exit(out.every(Boolean) ? 0 : 1);
})().catch(e => { console.error('SCRIPT ERROR', e.message.split('\n')[0]); process.exit(2); });
