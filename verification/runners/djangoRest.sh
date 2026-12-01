#!/bin/sh
# Django REST framework: installs the dependencies, audits them with pip-audit and runs the tests with pytest, with deprecation
# warnings as errors.
set -e
docker run --rm -v controller2api-pip:/root/.cache/pip -v "$1:/app" -w /app python:3.12-slim sh -ec '
  pip install -q --root-user-action=ignore -r requirements-dev.txt pip-audit
  pip-audit --progress-spinner off -r requirements.txt
  python -m pytest -q -W error::DeprecationWarning
'
