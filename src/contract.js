// Loads the published OpenAPI contract and wires it into the app:
// - serves the raw file at /openapi.yaml and Swagger UI at /docs
// - validates every incoming request against the contract
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const YAML = require('yaml');
const swaggerUi = require('swagger-ui-express');
const OpenApiValidator = require('express-openapi-validator');

const SPEC_PATH = path.join(__dirname, '..', 'openapi', 'dibs.yaml');

function loadSpec() {
  return YAML.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
}

function contractDocsRouter(spec) {
  const router = express.Router();
  router.get('/openapi.yaml', (req, res) => {
    res.type('application/yaml').sendFile(SPEC_PATH);
  });
  router.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));
  return router;
}

function contractValidator(spec) {
  return OpenApiValidator.middleware({
    apiSpec: spec,
    validateRequests: { allowUnknownQueryParameters: false },
    validateResponses: false,
    // Checks that a bearer token is present; the auth middleware (#9) verifies it.
    validateSecurity: true,
  });
}

module.exports = { loadSpec, contractDocsRouter, contractValidator, SPEC_PATH };
