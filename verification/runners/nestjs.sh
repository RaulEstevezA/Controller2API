#!/bin/sh
# NestJS: installs the dependencies, audits the ones the API runs with, checks the types, runs the tests and
# builds the application as it is started (tsc with decorator metadata).
set -e
docker run --rm -v controller2api-npm:/root/.npm -v "$1:/app" -w /app node:24-slim sh -ec '
  npm install --no-fund --loglevel=error
  npm audit --omit=dev --audit-level=high
  npx tsc --noEmit
  npx vitest run
  npm run build
'
