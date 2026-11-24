// The Resend client: headers, timeout, and which failures are worth retrying.
const { test } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createResendClient, EmailError } = require('../../src/data/resend');

const EMAIL = { to: 'ana@dibs.test', subject: 'Hi', text: 'Code 123456', idempotencyKey: 'loan-1' };

function fakeFetch(status, body) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { impl, calls };
}

function client(fetchImpl, extra = {}) {
  return createResendClient({
    apiUrl: 'https://api.example.test/',
    apiKey: 're_test',
    from: 'Dibs <noreply@dibs.test>',
    fetchImpl,
    ...extra,
  });
}

test('sends one POST /emails with the key, the Idempotency-Key and a timeout', async () => {
  const { impl, calls } = fakeFetch(200, { id: 'msg_1' });
  const result = await client(impl).send(EMAIL);
  assert.deepStrictEqual(result, { id: 'msg_1' });
  assert.strictEqual(calls.length, 1);
  const { url, init } = calls[0];
  assert.strictEqual(url, 'https://api.example.test/emails');
  assert.strictEqual(init.method, 'POST');
  assert.strictEqual(init.headers.Authorization, 'Bearer re_test');
  assert.strictEqual(init.headers['Idempotency-Key'], 'loan-1');
  assert.ok(init.signal instanceof AbortSignal);
  const body = JSON.parse(init.body);
  assert.deepStrictEqual(body.to, ['ana@dibs.test']);
  assert.strictEqual(body.from, 'Dibs <noreply@dibs.test>');
});

for (const status of [500, 502, 503, 429]) {
  test(`a ${status} answer is retryable`, async () => {
    const { impl } = fakeFetch(status, { message: 'busy' });
    await assert.rejects(client(impl).send(EMAIL), (err) => {
      assert.ok(err instanceof EmailError);
      assert.strictEqual(err.retryable, true);
      assert.strictEqual(err.status, status);
      return true;
    });
  });
}

for (const status of [400, 401, 403, 422]) {
  test(`a ${status} answer is not retried`, async () => {
    const { impl } = fakeFetch(status, { message: 'bad' });
    await assert.rejects(client(impl).send(EMAIL), (err) => err.retryable === false);
  });
}

test('a refused connection is retryable', async () => {
  // Nothing listens on port 9 (discard), so the connection is refused at once.
  const c = createResendClient({ apiUrl: 'http://127.0.0.1:9', apiKey: 'k', from: 'x@y.z' });
  await assert.rejects(c.send(EMAIL), (err) => err.retryable === true && /reach/.test(err.message));
});

test('an API that never answers times out and is retryable', async () => {
  const server = http.createServer(() => {}); // accepts, never replies
  await new Promise((resolve) => server.listen(0, resolve));
  const started = Date.now();
  try {
    const c = createResendClient({
      apiUrl: `http://127.0.0.1:${server.address().port}`,
      apiKey: 'k',
      from: 'x@y.z',
      timeoutMs: 150,
    });
    await assert.rejects(c.send(EMAIL), (err) => {
      assert.strictEqual(err.retryable, true);
      assert.match(err.message, /within 150 ms/);
      return true;
    });
    assert.ok(Date.now() - started < 2000, 'gave up close to the timeout');
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('the client refuses to start without an API key', () => {
  assert.throws(() => createResendClient({ apiUrl: 'x', apiKey: '', from: 'x' }), /API key/);
});
