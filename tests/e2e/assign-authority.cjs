/* eslint-disable -- manual browser verification setup, not part of the vitest suite */
const B = 'http://localhost:3999'; const ids = require(process.env.IDS || '/tmp/pipeline-ids.json'); let cookie;
(async () => {
  let r = await fetch(B + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify({ email: 'admin@smoke.test', password: 'SmokeTest-1234' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  r = await fetch(B + '/api/authority-assignments', { method: 'POST', headers: { 'content-type': 'application/json', origin: B, cookie }, body: JSON.stringify({ userId: ids.approver, tenderId: ids.tenderId }) });
  console.log('authority assign', r.status, (await r.text()).slice(0, 160));
})();
