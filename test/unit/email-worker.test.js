// The email worker against a fake outbox and a fake provider: no network, no database.
const { test } = require('node:test');
const assert = require('node:assert');
const { createEmailWorker, composeEmail, backoffMs } = require('../../src/workers/email-worker');
const { EmailError } = require('../../src/data/resend');

const LOAN_ID = '0b6f2a52-8a8e-4a43-9d3e-1d2d3c4b5a69';

// In-memory outbox with the same contract as src/data/email-outbox.js.
function fakeOutbox() {
  const job = {
    id: 'job-1',
    loanId: LOAN_ID,
    idempotencyKey: LOAN_ID,
    attempts: 0,
    status: 'pending',
    to: 'ana@dibs.test',
    borrowerName: 'Ana',
    itemName: 'Basketball',
    pickupCode: '424242',
    pickupDeadline: '2026-11-24T20:30:00Z',
    waits: [],
  };
  return {
    job,
    async claimDue() {
      // Ignores next_attempt_at so a test can run every try back to back.
      if (job.status !== 'pending') return [];
      job.status = 'sending';
      job.attempts += 1;
      return [{ ...job }];
    },
    async loanIsHeld() {
      return job.loanStatus !== 'cancelled';
    },
    async markSent(_id, providerId) {
      if (job.status === 'skipped') return false;
      Object.assign(job, { status: 'sent', providerId });
      return true;
    },
    async markSkipped() {
      Object.assign(job, { status: 'skipped' });
    },
    async markRetry(_id, delayMs, error) {
      Object.assign(job, { status: 'pending', lastError: error });
      job.waits.push(delayMs);
    },
    async markFailed(_id, error) {
      Object.assign(job, { status: 'failed', lastError: error });
    },
  };
}

// A provider that plays back a script: an Error to throw, or a result to return.
function scriptedMailer(script) {
  const calls = [];
  return {
    name: 'fake',
    calls,
    async send(email) {
      calls.push(email);
      const next = script[Math.min(calls.length, script.length) - 1];
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const down = () => new EmailError('Email API answered 503: down', { retryable: true, status: 503 });
const rejected = () =>
  new EmailError('Email API answered 422: bad', { retryable: false, status: 422 });

function worker(outbox, mailer, extra = {}) {
  return createEmailWorker({ outbox, mailer, baseDelayMs: 1000, log: () => {}, ...extra });
}

async function drain(w) {
  const outcomes = [];
  for (let i = 0; i < 10; i++) {
    const pass = await w.runOnce();
    if (pass.length === 0) break;
    outcomes.push(...pass);
  }
  return outcomes;
}

test('a sent email log line carries the request id from the claim', async () => {
  const outbox = fakeOutbox();
  outbox.job.requestId = 'trace-1234-abcd';
  const lines = [];
  const mailer = scriptedMailer([{ id: 'msg_1' }]);
  const log = {
    info(fields, message) {
      lines.push({ fields, message });
    },
  };
  assert.deepStrictEqual(await drain(worker(outbox, mailer, { log })), ['sent']);
  assert.strictEqual(lines[0].fields.requestId, 'trace-1234-abcd');
  assert.strictEqual(lines[0].fields.loanId, LOAN_ID);
});

test('a job is sent once, with the loan id as Idempotency-Key', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([{ id: 'msg_1' }]);
  assert.deepStrictEqual(await drain(worker(outbox, mailer)), ['sent']);
  assert.strictEqual(outbox.job.status, 'sent');
  assert.strictEqual(outbox.job.providerId, 'msg_1');
  assert.strictEqual(mailer.calls.length, 1);
  assert.strictEqual(mailer.calls[0].idempotencyKey, LOAN_ID);
  assert.strictEqual(mailer.calls[0].to, 'ana@dibs.test');
  assert.match(mailer.calls[0].text, /424242/);
});

test('a 5xx is retried with growing waits, then sent with the same key', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([down(), down(), { id: 'msg_2' }]);
  const outcomes = await drain(worker(outbox, mailer, { random: () => 1 }));
  assert.deepStrictEqual(outcomes, ['retry', 'retry', 'sent']);
  assert.deepStrictEqual(outbox.job.waits, [1000, 2000]);
  assert.deepStrictEqual(
    mailer.calls.map((c) => c.idempotencyKey),
    [LOAN_ID, LOAN_ID, LOAN_ID],
  );
});

test('after the last try the job is failed, never more than maxAttempts calls', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([down()]);
  const outcomes = await drain(worker(outbox, mailer, { maxAttempts: 5 }));
  assert.deepStrictEqual(outcomes, ['retry', 'retry', 'retry', 'retry', 'failed']);
  assert.strictEqual(mailer.calls.length, 5);
  assert.strictEqual(outbox.job.status, 'failed');
  assert.match(outbox.job.lastError, /503/);
});

test('a hold that was cancelled is not emailed', async () => {
  const outbox = fakeOutbox();
  outbox.job.loanStatus = 'cancelled';
  const mailer = scriptedMailer([{ id: 'msg_no' }]);
  assert.deepStrictEqual(await drain(worker(outbox, mailer)), ['skipped']);
  assert.strictEqual(mailer.calls.length, 0);
  assert.strictEqual(outbox.job.status, 'skipped');
});

test('a 4xx is not retried', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([rejected()]);
  assert.deepStrictEqual(await drain(worker(outbox, mailer)), ['failed']);
  assert.strictEqual(mailer.calls.length, 1);
  assert.match(outbox.job.lastError, /422/);
});

test('an unexpected error (not an EmailError) is treated as retryable', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([new Error('socket hang up'), { id: 'msg_3' }]);
  assert.deepStrictEqual(await drain(worker(outbox, mailer)), ['retry', 'sent']);
});

test('EMAIL_REDIRECT_TO sends every email to one inbox', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([{ id: 'x' }]);
  await drain(worker(outbox, mailer, { redirectTo: 'me@example.com' }));
  assert.strictEqual(mailer.calls[0].to, 'me@example.com');
});

test('backoff doubles, stays in the upper half of its window, and is capped', () => {
  const opts = { baseMs: 1000, maxMs: 5000 };
  assert.strictEqual(backoffMs(1, { ...opts, random: () => 0 }), 500);
  assert.strictEqual(backoffMs(1, { ...opts, random: () => 1 }), 1000);
  assert.strictEqual(backoffMs(3, { ...opts, random: () => 1 }), 4000);
  assert.strictEqual(backoffMs(10, { ...opts, random: () => 1 }), 5000);
  for (let i = 0; i < 100; i++) {
    const wait = backoffMs(2, opts);
    assert.ok(wait >= 1000 && wait <= 2000, `wait ${wait}`);
  }
});

test('the email has the code, the item and the deadline, with HTML escaped', () => {
  const email = composeEmail({
    borrowerName: '<Ana>',
    itemName: 'Board game: Catan',
    pickupCode: '012345',
    pickupDeadline: '2026-11-24T20:30:00Z',
  });
  assert.match(email.subject, /012345/);
  assert.match(email.text, /Board game: Catan/);
  assert.match(email.text, /Nov 24, 2026/);
  assert.match(email.html, /&lt;Ana&gt;/);
  assert.doesNotMatch(email.html, /<Ana>/);
});

test('start and stop: stop waits for the pass in progress', async () => {
  const outbox = fakeOutbox();
  const mailer = scriptedMailer([{ id: 'x' }]);
  const w = worker(outbox, mailer, { pollMs: 5 });
  w.start();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await w.stop();
  assert.strictEqual(outbox.job.status, 'sent');
});
