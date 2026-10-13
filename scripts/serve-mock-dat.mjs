// Usage: node scripts/serve-mock-dat.mjs you+test@gmail.com
// Serves a fake DAT results page on http://localhost:8765. Every search adds one new Atlanta -> Dallas load,
// and every load's "details" response contains the broker contact (the email you pass in).
import { createServer } from 'node:http';

const port = 8765;
const email = process.argv[2] ?? 'broker@example.com';
let counter = 0;

const load = (n) => ({
  resultId: `mock-${n}`,
  postersReferenceId: `REF${n}`,
  posterInfo: { companyName: 'Mock Logistics', credit: { creditScore: 90, daysToPay: 28 } },
  posterDotIds: { brokerMcNumber: '123456' },
  origin: { city: 'Atlanta', stateProv: 'GA' },
  destination: { city: 'Dallas', stateProv: 'TX' },
  trip: 800,
  deadhead: 20,
  rateInfo: { rate: { rateUsd: 2400 } },
  assetInfo: { equipmentType: 'VAN' },
  capacity: { maximumWeightPounds: 40000, maximumLengthFeet: 53, fullPartial: 'FULL' },
  availability: { earliestWhen: '2026-10-14T08:00:00Z' },
});

const page = `<!doctype html><meta charset="utf-8"><title>Mock DAT</title>
<h1>Mock DAT results</h1>
<button id="refresh">Refresh</button>
<ul id="list"></ul>
<script>
function search() {
  const xhr = new XMLHttpRequest();                      // DAT One uses XHR for its GraphQL search
  xhr.open('POST', '/graphql?op=find');
  xhr.setRequestHeader('content-type', 'application/json');
  xhr.onload = () => {
    const results = JSON.parse(xhr.responseText).data.findLoads.results;
    document.getElementById('list').replaceChildren(...results.map((r) => {
      const li = document.createElement('li');
      li.textContent = r.resultId + ': ' + r.origin.city + ' to ' + r.destination.city;
      return li;
    }));
    for (const r of results) fetch('/graphql?op=details&id=' + r.resultId, { method: 'POST' }); // as if each load were opened
  };
  xhr.send('{}');
}
document.getElementById('refresh').addEventListener('click', search);
search();
</script>`;

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === '/graphql') {
    res.setHeader('content-type', 'application/json');
    const op = url.searchParams.get('op');
    if (op === 'find') {
      counter++;
      const results = [counter, counter - 1, counter - 2].filter((n) => n > 0).map(load);
      return res.end(JSON.stringify({ data: { findLoads: { results } } }));
    }
    if (op === 'details') {
      return res.end(JSON.stringify({ data: { getLoadDetails: { resultId: url.searchParams.get('id'), contact: { email, phone: '(555) 010-0100' } } } }));
    }
    res.statusCode = 400;
    return res.end('{}');
  }
  res.setHeader('content-type', 'text/html');
  res.end(page);
}).listen(port, () => console.log(`Mock DAT on http://localhost:${port}  (broker email: ${email})`));
