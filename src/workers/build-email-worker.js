// Wires the email worker from config: Resend when RESEND_API_KEY is set, the console
// stand-in otherwise. Used by src/server.js (worker inside the API process) and by
// src/worker.js (worker on its own).
const { createEmailOutboxRepo } = require('../data/email-outbox');
const { createResendClient, createConsoleMailer } = require('../data/resend');
const { createEmailWorker } = require('./email-worker');

function buildEmailWorker(pool, email, log = console.log) {
  // The console mailer and these startup lines take a function. A pino logger is an object,
  // so wrap it. The worker itself gets the logger and writes JSON with the request id.
  const line = typeof log === 'function' ? log : (message) => log.info(message);
  const mailer = email.apiKey
    ? createResendClient({
        apiUrl: email.apiUrl,
        apiKey: email.apiKey,
        from: email.from,
        timeoutMs: email.timeoutMs,
      })
    : createConsoleMailer(line);
  if (email.apiKey) line(`sending pickup email through ${email.apiUrl}`);
  if (email.redirectTo) line(`every pickup email goes to ${email.redirectTo}`);
  return createEmailWorker({
    outbox: createEmailOutboxRepo(pool),
    mailer,
    maxAttempts: email.maxAttempts,
    baseDelayMs: email.retryBaseMs,
    maxDelayMs: email.retryMaxMs,
    // Longer than any single send can take, so a live worker never loses its lease.
    leaseMs: Math.max(30000, email.timeoutMs * 3),
    pollMs: email.pollMs,
    redirectTo: email.redirectTo,
    timeZone: email.timeZone,
    log,
  });
}

module.exports = { buildEmailWorker };
