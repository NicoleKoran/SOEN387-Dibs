#!/bin/sh
# Start command for the Render deploy (render.yaml). Applies migrations, adds the demo
# accounts if they are missing (seed does nothing the second time), then starts the API.
set -e
node node_modules/node-pg-migrate/bin/node-pg-migrate.js up --migrations-dir migrations
node scripts/seed.js
exec node src/server.js
