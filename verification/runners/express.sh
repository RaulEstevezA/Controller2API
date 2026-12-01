#!/bin/sh
# Express: installs the dependencies, audits the ones the API runs with, checks the types and runs the tests.
set -e
docker run --rm -v controller2api-npm:/root/.npm -v "$1:/app" -w /app node:24-slim sh -ec '
  npm install --no-fund --loglevel=error
  npm audit --omit=dev --audit-level=high
  npx tsc --noEmit
  npx vitest run
'
