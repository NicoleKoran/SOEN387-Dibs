// One JSON logger for the process. Every line is one object, so an operator can
// follow a request id from the access line into the email worker (issue #25).
const pino = require('pino');

function createLogger() {
  const level = process.env.LOG_LEVEL || 'info';
  return pino({ level, base: undefined });
}

module.exports = { createLogger };
