/* eslint-disable -- manual browser verification setup (API-driven), not part of the vitest suite */
// Prepares a scratch database: 5 users, a verified supplier x2, a published tender with 2 bids,
// a committee member, evaluation set-up, closed tender, authority for the admin. Evaluation scoring,
// report, award decision, contract, amendment, performance and reevaluation are then done in the browser.
const { MongoClient } = require('mongodb');
const B = 'http://localhost:3999'; const PW = 'SmokeTest-1234';
const jar = {}; const SUF = process.env.SUF || ''; const TITLE = process.env.TITLE || 'Pipeline road works'; const IDS = process.env.IDS || '/tmp/pipeline-ids.json';
async function call(who, method, path, body) {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', origin: B, ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
  const j = await r.json().catch(() => ({})); return { status: r.status, j };
}
const must = (label, r, ok = [200, 201]) => { if (!ok.includes(r.status)) { console.log('FAIL', label, r.status, JSON.stringify(r.j).slice(0, 300)); process.exit(1); } console.log('ok  ', label); return r.j.data || r.j; };
(async () => {
  const names = { admin: 'Smoke Admin', broker: 'Smoke Broker', ['supplier' + SUF]: 'Smoke Supplier' + SUF, ['supplier2' + SUF]: 'Second Supplier' + SUF, committee: 'Smoke Committee', approver: 'Award Approver' };
  for (const [k, n] of Object.entries(names)) { const r = await call(k, 'POST', '/api/auth/register', { fullName: n, email: `${k}@smoke.test`, password: PW }); if (![200, 201, 409].includes(r.status)) must('register ' + k, r); }
  const c = await MongoClient.connect(process.env.MONGODB_URI); const d = c.db(process.env.MONGODB_DB_NAME);
  const role = async n => (await d.collection('roles').findOne({ roleName: n }))._id;
  const set = (e, r) => d.collection('users').updateOne({ email: `${e}@smoke.test` }, { $set: { roleId: r, status: 'Active' } });
  await set('admin', await role('Administrator')); await set('broker', await role('Procurement Broker')); await set('committee', await role('Evaluation Committee'));
  await set('approver', await role('Administrator')); await set('supplier' + SUF, await role('Supplier')); await set('supplier2' + SUF, await role('Supplier'));
  const uid = async e => { const u = await d.collection('users').findOne({ email: `${e}@smoke.test` }); return String(u._id ?? u.userId); };
  const ids = { committee: await uid('committee'), admin: await uid('admin'), approver: await uid('approver') };
  await c.close();
  for (const k of ['admin', 'broker', 'supplier' + SUF, 'supplier2' + SUF, 'committee', 'approver']) must('login ' + k, await call(k, 'POST', '/api/auth/login', { email: `${k}@smoke.test`, password: PW }));
  const sup = {};
  for (const [k, nm] of [['supplier' + SUF, 'Smoke Ltd' + SUF], ['supplier2' + SUF, 'Second Co' + SUF]]) {
    sup[k] = must('profile ' + k, await call(k, 'POST', '/api/suppliers', { companyName: nm, registrationNumber: 'REG-' + k, email: `info@${k}.test`, phoneNumber: '+251911000000', address: 'Addis Ababa' }));
    const sid = (sup[k].supplier || sup[k]).supplierId;
    must('verify ' + k, await call('broker', 'POST', `/api/suppliers/${sid}/verification`, { status: 'Verified' }));
  }
  const t = must('tender', await call('broker', 'POST', '/api/tenders', { title: TITLE, description: 'Build a road', category: 'Consultancy', estimatedBudget: 500000, submissionDeadline: '2031-06-01T10:00:00.000Z', requirements: ['Licence'], evaluationCriteria: ['Price', 'Experience'] }));
  const tid = (t.tender || t).tenderId;
  must('publish', await call('broker', 'POST', `/api/tenders/${tid}/publish`, {}));
  must('setup', await call('broker', 'PUT', `/api/tenders/${tid}/evaluation-setup`, { procurementType: 'Consultancy', minimumTechnicalScore: 50, technicalWeight: 70, financialWeight: 30 }));
  must('bid 1', await call('supplier' + SUF, 'POST', '/api/bids', { tenderId: tid, technicalProposal: 'We build well.', financialProposal: 450000 }));
  must('bid 2', await call('supplier2' + SUF, 'POST', '/api/bids', { tenderId: tid, technicalProposal: 'We build cheaply.', financialProposal: 400000 }));
  // The API has no early closure (decision 4), so the scratch deadline is moved into the past directly before closing.
  { const c2 = await MongoClient.connect(process.env.MONGODB_URI); const r = await c2.db(process.env.MONGODB_DB_NAME).collection('tenders').updateOne({ $or: [{ tenderId: tid }, { _id: tid }] }, { $set: { submissionDeadline: new Date('2020-01-01T00:00:00Z') } }); console.log('deadline moved', r.modifiedCount); await c2.close(); }
  must('close', await call('broker', 'POST', `/api/tenders/${tid}/close`, {}));
  must('committee assign', await call('admin', 'POST', `/api/tenders/${tid}/committee`, { evaluatorId: ids.committee }));
  require('fs').writeFileSync(IDS, JSON.stringify({ ...ids, tenderId: tid }));
  const ar = await call('admin', 'POST', '/api/authority-assignments', { userId: ids.approver, tenderId: tid }); console.log('authority assign', ar.status, ar.status === 403 ? '(closed until AWARD_AUTHORITY_ADMIN_USER_IDS names the admin; rerun after restart)' : '');
  console.log('TENDER', tid);
  require('fs').writeFileSync('/tmp/pipeline.json', JSON.stringify({ tenderId: tid }));
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
