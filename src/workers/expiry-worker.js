// Background worker: puts an unclaimed hold back in the pool (issue #24).
//
// A claim reserves a unit for 30 minutes. If nobody picks it up, this worker
// expires the loan. The update only matches a loan that is still `held`, so a
// pickup that lands in the same moment keeps the item and this pass does nothing
// to that row. Two workers can poll together; the loser of the update returns
// the unit zero times.

function write(log, fields, message) {
  if (log && typeof log.info === 'function') log.info(fields, message);
  else if (typeof log === 'function') log(message);
}

function createExpiryWorker({ loans, pollMs = 5000, log = console.log }) {
  let timer = null;
  let running = null;
  let stopped = true;

  async function runOnce() {
    const released = await loans.releaseExpiredHolds();
    if (released > 0) write(log, { released }, 'released unclaimed holds');
    return released;
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(async () => {
      running = runOnce().catch((err) => write(log, { err: err.message }, 'expiry pass failed'));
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
      write(log, {}, 'expiry worker started');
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

module.exports = { createExpiryWorker };
