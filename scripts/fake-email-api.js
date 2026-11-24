// A stand-in for the Resend API, for demos and manual testing. Never used in production.
//
//   npm run email:fake                 # listens on http://localhost:4010
//   EMAIL_API_URL=http://localhost:4010 RESEND_API_KEY=fake npm run dev
//
// Switch how it behaves while everything runs, from another terminal:
//   curl -X POST localhost:4010/mode/ok      # accepts every email (default)
//   curl -X POST localhost:4010/mode/down    # answers 503: the worker retries, then gives up
//   curl -X POST localhost:4010/mode/hang    # never answers: shows the 5 s timeout
//   curl -X POST localhost:4010/mode/reject  # answers 422: not retried at all
//   curl -X POST localhost:4010/mode/lost    # "sends" but the answer is lost: the retry
//                                            # carries the same Idempotency-Key, so no 2nd email
//
// Like Resend, it remembers each Idempotency-Key and answers a repeat with the first result
// instead of "sending" again.
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const MODES = ['ok', 'down', 'hang', 'reject', 'lost'];
const port = Number(process.env.FAKE_EMAIL_PORT || 4010);
let mode = MODES.includes(process.argv[2]) ? process.argv[2] : 'ok';
const sent = new Map();

function reply(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const switchTo = req.method === 'POST' && req.url.match(/^\/mode\/(\w+)$/);
  if (switchTo && MODES.includes(switchTo[1])) {
    mode = switchTo[1];
    console.log(`[fake-email] mode is now ${mode}`);
    return reply(res, 200, { mode });
  }
  if (req.method !== 'POST' || req.url !== '/emails') return reply(res, 404, { message: 'nope' });

  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const key = req.headers['idempotency-key'];
    if (mode === 'hang') return console.log(`[fake-email] key=${key} hanging`);
    if (mode === 'down') {
      console.log(`[fake-email] key=${key} -> 503`);
      return reply(res, 503, { name: 'service_unavailable', message: 'Fake outage' });
    }
    if (mode === 'reject') {
      console.log(`[fake-email] key=${key} -> 422`);
      return reply(res, 422, { name: 'validation_error', message: 'Fake rejection' });
    }
    if (key && sent.has(key)) {
      console.log(`[fake-email] key=${key} seen before, not sent again`);
      return reply(res, 200, { id: sent.get(key) });
    }
    const id = randomUUID();
    if (key) sent.set(key, id);
    if (mode === 'lost') {
      console.log(`[fake-email] key=${key} SENT, but the answer is lost (no reply)`);
      mode = 'ok'; // only the first answer goes missing
      return;
    }
    let email = {};
    try {
      email = JSON.parse(raw);
    } catch {
      // ignore
    }
    console.log(`[fake-email] key=${key} SENT to ${email.to}: ${email.subject}`);
    reply(res, 200, { id });
  });
});

server.listen(port, () => console.log(`[fake-email] listening on ${port}, mode ${mode}`));
