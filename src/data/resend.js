// Data-source layer for Resend, the email company. The only file that calls its API.
//
// Every call has a hard timeout (5 s by default). A failure comes back as an EmailError
// whose `retryable` says what the worker should do:
//   - timeout, network error, 5xx, 429 (rate limited): try again later
//   - any other 4xx (bad key, bad address...): trying again would fail the same way

class EmailError extends Error {
  constructor(message, { retryable, status = null }) {
    super(message);
    this.name = 'EmailError';
    this.retryable = retryable;
    this.status = status;
  }
}

function createResendClient({ apiUrl, apiKey, from, timeoutMs = 5000, fetchImpl = fetch }) {
  if (!apiKey) throw new Error('Resend needs an API key');
  const endpoint = `${apiUrl.replace(/\/+$/, '')}/emails`;

  return {
    name: 'resend',

    /** Sends one email. Resolves to { id } or throws an EmailError. */
    async send({ to, subject, text, html, idempotencyKey }) {
      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            // Resend keeps the first result for this key for 24 hours, so a retry after a
            // lost response does not send a second email.
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify({ from, to: [to], subject, text, html }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (err.name === 'TimeoutError' || err.name === 'AbortError') {
          throw new EmailError(`No answer from the email API within ${timeoutMs} ms`, {
            retryable: true,
          });
        }
        const reason = (err.cause && err.cause.code) || err.message;
        throw new EmailError(`Could not reach the email API (${reason})`, { retryable: true });
      }

      let body = null;
      try {
        body = await res.json();
      } catch {
        // Not JSON, e.g. a proxy error page. The status code is enough.
      }
      if (res.ok) return { id: body && body.id ? String(body.id) : null };

      const detail = (body && (body.message || body.name)) || res.statusText || 'error';
      throw new EmailError(`Email API answered ${res.status}: ${detail}`, {
        retryable: res.status >= 500 || res.status === 429,
        status: res.status,
      });
    },
  };
}

/**
 * Stand-in used when RESEND_API_KEY is not set: prints the email instead of sending it,
 * so the app runs on a laptop without an account.
 */
function createConsoleMailer(log = console.log) {
  return {
    name: 'console',
    async send({ to, subject, text, idempotencyKey }) {
      log(
        `[email] (not sent, no RESEND_API_KEY) to=${to} key=${idempotencyKey}\n${subject}\n${text}`,
      );
      return { id: `console-${idempotencyKey}` };
    },
  };
}

module.exports = { createResendClient, createConsoleMailer, EmailError };
