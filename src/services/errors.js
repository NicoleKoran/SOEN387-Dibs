// Errors the domain layer throws. The interface layer turns them into
// problem details (see src/routes/errors.js); services never touch HTTP.
class DomainError extends Error {
  /**
   * @param {number} status HTTP status the interface layer should use
   * @param {string} type short machine-readable code, e.g. 'none-available'
   * @param {string} title human-readable summary
   * @param {string} [detail] extra explanation for the caller
   */
  constructor(status, type, title, detail) {
    super(detail || title);
    this.status = status;
    this.problemType = type;
    this.title = title;
    this.detail = detail;
  }
}

const unauthorized = (detail) => new DomainError(401, 'unauthorized', 'Unauthorized', detail);
const forbidden = (detail) => new DomainError(403, 'forbidden', 'Forbidden', detail);
const notFound = (detail) => new DomainError(404, 'not-found', 'Not found', detail);

module.exports = { DomainError, unauthorized, forbidden, notFound };
