FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY openapi ./openapi
COPY migrations ./migrations
COPY scripts ./scripts
COPY src ./src
USER node
EXPOSE 3000
# Apply any new migrations, then start the API. Migrations are ordered and only
# run once each, so restarting the container is safe.
CMD ["sh", "-c", "node node_modules/node-pg-migrate/bin/node-pg-migrate.js up --migrations-dir migrations && exec node src/server.js"]
