// Usage: node scripts/smoke-api.mjs http://127.0.0.1:8787 dev-key
const [base, key] = process.argv.slice(2);
if (!base || !key) { console.error('usage: node scripts/smoke-api.mjs <baseUrl> <accessKey>'); process.exit(2); }

async function call(method, path, body, k = key) {
  const res = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
let failed = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ' -> ' + JSON.stringify(extra)}`);
  if (!cond) failed++;
}

const unique = `SMOKE-${Date.now()}`;
check('401 without key', (await call('GET', '/api/settings', undefined, 'bad')).status === 401);
const s = await call('GET', '/api/settings');
check('settings default', s.status === 200 && s.body.mode === 'review', s);
const put = await call('PUT', '/api/settings', { ...s.body, rpmMin: 2.5, destinations: ['tx'] });
check('settings put normalizes', put.status === 200 && put.body.destinations[0] === 'TX', put);
check('settings persisted', (await call('GET', '/api/settings')).body.rpmMin === 2.5);

const load = { datLoadId: unique, origin: 'Atlanta, GA', destination: 'Dallas, TX', miles: 800, rate: 2400, equipment: 'Van',
  weight: null, length: null, size: 'full', pickupDate: '2026-10-14', deadheadMiles: 10, brokerName: 'Smoke Co',
  brokerEmail: 'smoke@example.com', brokerPhone: null, brokerMc: '123456', creditScore: 88, daysToPay: 28, raw: { a: 1 }, status: 'queued' };
const a = await call('POST', '/api/loads', load);
check('load created with rpm 3 and broker fields', a.status === 201 && a.body.load.rpm === 3 && a.body.load.brokerMc === '123456' && a.body.load.creditScore === 88, a);
const b = await call('POST', '/api/loads', load);
check('duplicate load returns created:false', b.status === 200 && b.body.created === false, b);
const id = a.body.load.id;
check('approve', (await call('POST', `/api/loads/${id}/approve`)).body.status === 'approved');
check('pending includes load', (await call('GET', '/api/pending-approvals')).body.some((l) => l.id === id));
const em = await call('POST', '/api/emails', { loadId: id, gmailMessageId: 'm', gmailThreadId: 't', subject: 's', body: 'b', sentAt: new Date().toISOString(), status: 'sent', error: null });
check('email recorded', em.status === 201, em);
check('load now sent', (await call('GET', `/api/loads/${id}`)).body.load.status === 'sent');
const rp = { emailId: em.body.id, gmailMessageId: `r-${unique}`, fromAddress: 'smoke@example.com', receivedAt: new Date().toISOString(), bodyText: 'hi $2,400', hintRate: 2400, hintPickup: null };
check('reply recorded', (await call('POST', '/api/replies', rp)).status === 201);
check('reply deduped', (await call('POST', '/api/replies', rp)).body.created === false);
check('load now replied', (await call('GET', `/api/loads/${id}`)).body.load.status === 'replied');
check('heartbeat', (await call('POST', '/api/heartbeat')).body.ok === true);
const st = await call('GET', '/api/stats');
check('stats has lastSeenAt', st.body.lastSeenAt !== null, st);
check('event stored', (await call('POST', '/api/events', { type: 'smoke', detail: 'ok' })).status === 201);

const auto = await call('POST', '/api/loads', { ...load, datLoadId: `${unique}-AUTO`, status: 'approved' });
const rq = await call('POST', `/api/loads/${auto.body.load.id}/requeue`);
check('requeue approved -> queued', rq.status === 200 && rq.body.status === 'queued', rq);
const rq2 = await call('POST', `/api/loads/${auto.body.load.id}/requeue`);
check('requeue 409 from queued', rq2.status === 409, rq2);

const ne = await call('POST', '/api/loads', { ...load, datLoadId: `${unique}-NOEMAIL`, brokerEmail: null, status: 'no_email' });
const neId = ne.body.load.id;
const bad = await call('POST', `/api/loads/${neId}/contact`, { brokerEmail: 'a@b.com\r\nBcc: x@y.com' });
check('contact 400 on an unsafe email', bad.status === 400, bad);
const ct = await call('POST', `/api/loads/${neId}/contact`, { brokerEmail: 'found@example.com' });
check('contact no_email -> queued with email set', ct.status === 200 && ct.body.status === 'queued' && ct.body.brokerEmail === 'found@example.com', ct);
const ct2 = await call('POST', `/api/loads/${neId}/contact`, { brokerEmail: 'found@example.com' });
check('contact 409 afterwards', ct2.status === 409, ct2);

console.log(failed === 0 ? '\nAll smoke checks passed' : `\n${failed} smoke check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
