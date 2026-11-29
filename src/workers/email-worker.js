// Background worker: sends the pickup-code email for each new claim (issue #22).
//
// The claim already committed the loan and an outbox row together, so this worker is the
// only thing that talks to the email company, and the API never waits on it.
//
// Each loop takes due jobs from the outbox and sends them:
//   - accepted         → `sent`
//   - retryable error  → back to `pending`, next try after an exponential backoff with jitter
//   - permanent error, or the last try failed → `failed` (issue #23 flags the front desk)
// The Idempotency-Key is the loan id, so if Resend got the email but its answer was lost,
// the retry is recognised and nothing is sent twice.

function formatWhen(value, timeZone) {
  return new Date(value).toLocaleString('en-CA', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

/** The email for one job. Pure, so tests can check the wording. */
function composeEmail(job, { timeZone = 'America/Toronto' } = {}) {
  const until = formatWhen(job.pickupDeadline, timeZone);
  const subject = `Your Dibs pickup code: ${job.pickupCode}`;
  const text = [
    `Hi ${job.borrowerName},`,
    '',
    `You claimed: ${job.itemName}.`,
    `Show this code at the front desk: ${job.pickupCode}`,
    `Pick it up before ${until}, or the hold is released.`,
    '',
    'Dibs',
  ].join('\n');
  const html =
    `<p>Hi ${escapeHtml(job.borrowerName)},</p>` +
    `<p>You claimed: <strong>${escapeHtml(job.itemName)}</strong>.</p>` +
    `<p>Show this code at the front desk:</p>` +
    `<p style="font-size:28px;letter-spacing:4px"><strong>${escapeHtml(job.pickupCode)}</strong></p>` +
    `<p>Pick it up before ${escapeHtml(until)}, or the hold is released.</p>`;
  return { subject, text, html };
}

/**
 * Wait before the next try, after `attempt` tries have failed (1, 2, 3...).
 * Doubles each time up to maxMs; "equal jitter" picks a random point in the upper half,
 * so many failed jobs do not all retry at the same instant.
 */
function backoffMs(attempt, { baseMs, maxMs, random = Math.random }) {
  const ceiling = Math.min(maxMs, baseMs * 2 ** (attempt - 1));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

function write(log, fields, message) {
  if (log && typeof log.info === 'function') log.info(fields, message);
  else if (typeof log === 'function') log(message);
}

function createEmailWorker({
  outbox,
  mailer,
  maxAttempts = 5,
  baseDelayMs = 2000,
  maxDelayMs = 60000,
  leaseMs = 30000,
  pollMs = 1000,
  batchSize = 10,
  redirectTo = null,
  timeZone,
  random = Math.random,
  log = console.log,
}) {
  let timer = null;
  let running = null;
  let stopped = true;

  async function deliver(job) {
    // A cancel that won before this try must not send a code for a dead hold.
    const fields = { requestId: job.requestId || undefined, loanId: job.loanId };
    if (outbox.loanIsHeld && !(await outbox.loanIsHeld(job.loanId))) {
      if (outbox.markSkipped) await outbox.markSkipped(job.id);
      write(log, fields, 'pickup email skipped; the hold is no longer waiting for pickup');
      return 'skipped';
    }
    const email = composeEmail(job, { timeZone });
    const to = redirectTo || job.to;
    try {
      const { id } = await mailer.send({ ...email, to, idempotencyKey: job.idempotencyKey });
      const saved = await outbox.markSent(job.id, id);
      if (saved === false) {
        write(log, fields, 'pickup email skipped; the hold was cancelled during the send');
        return 'skipped';
      }
      write(log, { ...fields, attempt: job.attempts }, 'pickup email sent');
      return 'sent';
    } catch (err) {
      const reason = err.message || String(err);
      const retryable = err.retryable !== false;
      if (!retryable || job.attempts >= maxAttempts) {
        await outbox.markFailed(job.id, reason);
        const why = retryable ? `gave up after ${job.attempts} tries` : 'not retryable';
        write(log, { ...fields, err: reason }, `pickup email failed (${why})`);
        return 'failed';
      }
      const wait = backoffMs(job.attempts, { baseMs: baseDelayMs, maxMs: maxDelayMs, random });
      await outbox.markRetry(job.id, wait, reason);
      write(
        log,
        { ...fields, attempt: job.attempts, waitMs: wait },
        `pickup email failed; next try in ${(wait / 1000).toFixed(1)} s`,
      );
      return 'retry';
    }
  }

  /** One pass over the outbox. Returns how each job ended, for tests and logs. */
  async function runOnce() {
    const jobs = await outbox.claimDue(batchSize, leaseMs);
    return Promise.all(jobs.map(deliver));
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(async () => {
      running = runOnce().catch((err) =>
        write(log, { err: err.message }, 'email worker pass failed'),
      );
      await running;
      running = null;
      schedule();
    }, pollMs);
  }

  return {
    runOnce,
    start() {
      if (!stopped) return;
      stopped = false;
      write(log, { provider: mailer.name }, 'email worker started');
      schedule();
    },
    /** Stops polling and waits for the pass in progress, if any. */
    async stop() {
      stopped = true;
      clearTimeout(timer);
      if (running) await running;
    },
  };
}

module.exports = { createEmailWorker, composeEmail, backoffMs };
