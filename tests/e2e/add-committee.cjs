/* eslint-disable -- manual browser verification setup, not part of the vitest suite */
// The evaluation needs >= 3 conflict-free members. Adds two more members and completes THEIR evaluations through the API
// so the browser journey exercises the first member's UI work (scoring, completion, ranking, report).
const { MongoClient } = require('mongodb'); const B = 'http://localhost:3999'; const PW = 'SmokeTest-1234'; const { tenderId } = require(process.env.IDS || '/tmp/pipeline-ids.json'); const jar = {};
async function call(who, m, path, body) { const r = await fetch(B + path, { method: m, headers: { 'content-type': 'application/json', origin: B, ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body ? JSON.stringify(body) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, j }; }
const must = (l, r) => { if (![200, 201].includes(r.status)) { console.log('FAIL', l, r.status, JSON.stringify(r.j).slice(0, 250)); process.exit(1); } console.log('ok  ', l); return r.j.data; };
const lenient = (l, r) => console.log(r.status < 300 ? 'ok  ' : 'skip', l, r.status);
(async () => {
  const MODE = process.env.MODE || 'assign';
  if (MODE === 'assign') {
  const c = await MongoClient.connect(process.env.MONGODB_URI); const d = c.db(process.env.MONGODB_DB_NAME); const role = (await d.collection('roles').findOne({ roleName: 'Evaluation Committee' }))._id; const ids = {};
  await call('admin', 'POST', '/api/auth/login', { email: 'admin@smoke.test', password: PW });
  for (const k of ['committee2', 'committee3']) {
    await call(k, 'POST', '/api/auth/register', { fullName: k, email: `${k}@smoke.test`, password: PW });
    await d.collection('users').updateOne({ email: `${k}@smoke.test` }, { $set: { roleId: role, status: 'Active' } });
    const u = await d.collection('users').findOne({ email: `${k}@smoke.test` }); ids[k] = String(u.userId ?? u._id);
    must('login ' + k, await call(k, 'POST', '/api/auth/login', { email: `${k}@smoke.test`, password: PW }));
    lenient('assign ' + k, await call('admin', 'POST', `/api/tenders/${tenderId}/committee`, { evaluatorId: ids[k] }));
    lenient('declare ' + k, await call(k, 'POST', `/api/tenders/${tenderId}/committee/declaration`, { hasConflict: false }));
  }
  await c.close();
    return;
  }
  const jarLogin = async (k) => must('login ' + k, await call(k, 'POST', '/api/auth/login', { email: `${k}@smoke.test`, password: PW }));
  await jarLogin('committee2'); await jarLogin('committee3');
  const bids = must('bids', await call('committee2', 'GET', `/api/bids?tenderId=${tenderId}&limit=100`)).bids;
  for (const k of ['committee2', 'committee3']) for (const b of bids) {
    const ev = must('start', await call(k, 'POST', '/api/evaluations', { bidId: b.bidId })); const id = (ev.evaluation || ev).evaluationId;
    must('score', await call(k, 'PATCH', `/api/evaluations/${id}`, { technicalScore: b.financialProposal === 400000 ? 80 : 78, financialScore: b.financialProposal === 400000 ? 90 : 72, complianceResult: 'Compliant' }));
    must('complete', await call(k, 'POST', `/api/evaluations/${id}/complete`, {}));
  }
})();
