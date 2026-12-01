// Interface layer: one JSON line per request, carrying the correlation id from
// request-id.js. Services that log later in this request should use req.log so
// the id stays on the line.
function requestLog(logger) {
  return (req, res, next) => {
    const log = logger.child({ requestId: req.id });
    req.log = log;
    const started = Date.now();
    res.on('finish', () => {
      log.info(
        {
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          ms: Date.now() - started,
        },
        'request',
      );
    });
    next();
  };
}

module.exports = { requestLog };
