// Checks an HTTP response against openapi/dibs.yaml.
// OpenAPI 3 stores the schema under content.<media-type>.schema and shares
// models through components; openapi-response-validator wants that schema
// plus the components bag.
const OpenAPIResponseValidator = require('openapi-response-validator').default;

function documentedResponse(spec, method, route, status) {
  const operation = spec.paths[route] && spec.paths[route][method.toLowerCase()];
  if (!operation) throw new Error(`No ${method} ${route} in the contract`);

  let response = operation.responses[String(status)] || operation.responses.default;
  if (!response) {
    throw new Error(`${method} ${route} does not document status ${status}`);
  }
  if (response.$ref) {
    const name = response.$ref.split('/').pop();
    response = spec.components.responses[name];
  }
  return response;
}

/**
 * Throws when `body` is not a documented response for this operation.
 * `route` is the OpenAPI path (`/items`), not a URL with query or ids filled in.
 */
function assertMatchesContract(spec, { method, route, status, contentType, body }) {
  const response = documentedResponse(spec, method, route, status);
  if (!response.content) return;

  const media = Object.keys(response.content).find((type) =>
    String(contentType || '')
      .toLowerCase()
      .startsWith(type),
  );
  if (!media) {
    throw new Error(
      `${method} ${route} ${status} returned ${contentType}, which the contract does not list`,
    );
  }

  const validator = new OpenAPIResponseValidator({
    responses: { [String(status)]: { schema: response.content[media].schema } },
    components: spec.components,
  });
  const error = validator.validateResponse(String(status), body);
  if (error) {
    const detail = (error.errors || []).map((e) => `${e.path}: ${e.message}`).join('; ');
    throw new Error(
      `${method} ${route} ${status} does not match the contract: ${detail || error.message}`,
    );
  }
}

module.exports = { assertMatchesContract };
