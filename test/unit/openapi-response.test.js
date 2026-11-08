const { test } = require('node:test');
const assert = require('node:assert');
const { loadSpec } = require('../../src/contract');
const { assertMatchesContract } = require('../openapi-response');

const spec = loadSpec();

test('a health body that leaves the enum fails the contract check', () => {
  assert.throws(
    () =>
      assertMatchesContract(spec, {
        method: 'GET',
        route: '/healthz',
        status: 200,
        contentType: 'application/json',
        body: { status: 'up' },
      }),
    /does not match the contract/,
  );
});

test('a documented problem response passes', () => {
  assert.doesNotThrow(() =>
    assertMatchesContract(spec, {
      method: 'GET',
      route: '/items',
      status: 401,
      contentType: 'application/problem+json; charset=utf-8',
      body: { type: 'unauthorized', title: 'Unauthorized', status: 401 },
    }),
  );
});

test('an undocumented status fails', () => {
  assert.throws(
    () =>
      assertMatchesContract(spec, {
        method: 'GET',
        route: '/healthz',
        status: 500,
        contentType: 'application/json',
        body: {},
      }),
    /does not document status 500/,
  );
});
