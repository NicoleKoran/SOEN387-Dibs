// Interface layer: turns any error into an RFC 9457 problem details response.
// Never sends a stack trace. Domain error mapping is extended in #10.

const TITLES = {
  400: 'Bad request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not found',
  405: 'Method not allowed',
  409: 'Conflict',
  413: 'Payload too large',
  415: 'Unsupported media type',
  422: 'Unprocessable content',
  500: 'Internal server error',
};

const TYPES = {
  400: 'bad-request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not-found',
  405: 'method-not-allowed',
  409: 'conflict',
  413: 'payload-too-large',
  415: 'unsupported-media-type',
  422: 'unprocessable',
  500: 'internal',
};

function sendProblem(res, status, { type, title, detail, errors, requestId } = {}) {
  const body = {
    type: type || TYPES[status] || 'error',
    title: title || TITLES[status] || 'Error',
    status,
  };
  if (detail) body.detail = detail;
  if (errors && errors.length) body.errors = errors;
  if (requestId) body.requestId = requestId;
  res.status(status).type('application/problem+json').send(JSON.stringify(body));
}

function notFoundHandler(req, res) {
  sendProblem(res, 404, { detail: `No route for ${req.method} ${req.path}`, requestId: req.id });
}

function errorHandler(err, req, res, _next) {
  const status =
    Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;

  if (status === 500) {
    // Full error (with stack) goes to our logs only, tagged with the request id so it can
    // be found from what the caller sees. The caller gets a generic message.
    if (req.log) req.log.error({ err }, 'request failed');
    else console.error(`[${req.id}]`, err);
    return sendProblem(res, 500, {
      detail: 'Something went wrong on our side.',
      requestId: req.id,
    });
  }

  const errors = Array.isArray(err.errors)
    ? err.errors.map((e) => ({ path: e.path || '', message: e.message || String(e) }))
    : undefined;

  let detail = err.expose === false ? undefined : err.message;
  if (err.type === 'entity.parse.failed') detail = 'Request body is not valid JSON.';
  if (err.type === 'entity.too.large') detail = 'Request body is larger than 100 kB.';

  return sendProblem(res, status, {
    type: err.problemType,
    title: err.title,
    detail,
    errors,
    requestId: req.id,
  });
}

module.exports = { errorHandler, notFoundHandler, sendProblem };
