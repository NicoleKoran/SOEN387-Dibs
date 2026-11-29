// The production image is production, and it does not run as root (issue #25).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dockerfile = fs.readFileSync(path.join(__dirname, '..', '..', 'Dockerfile'), 'utf8');

test('the image is production, copies the contract, and runs as the node user', () => {
  assert.match(dockerfile, /ENV NODE_ENV=production/);
  assert.match(dockerfile, /COPY openapi/);
  assert.match(dockerfile, /^USER node$/m);
  assert.doesNotMatch(dockerfile, /NODE_DEBUG|inspect/);
});
