# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim

WORKDIR /app
RUN chown node:node /app

COPY --chown=node:node package.json package-lock.json ./

USER node

RUN npm ci --include=dev --no-audit --no-fund

COPY --chown=node:node . .

RUN mkdir -p examples/demo runs comparisons

# Verify the project without network access.
RUN --network=none npm run typecheck \
    && npm run lint \
    && npm run format:check \
    && npm run build \
    && npm run test:coverage \
    && node dist/cli.js demo --out /tmp/mlv-build-demo \
    && rm -rf /tmp/mlv-build-demo

CMD ["node", "dist/cli.js", "--help"]