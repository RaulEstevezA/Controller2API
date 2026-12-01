#!/bin/sh
# Laravel: installs the dependencies, audits them with Composer and runs the tests with PHPUnit.
set -e
docker run --rm -v controller2api-composer:/tmp/cache -e COMPOSER_CACHE_DIR=/tmp/cache -v "$1:/app" -w /app composer:2 sh -ec '
  composer install -q --no-interaction --no-progress
  composer audit --no-interaction
  vendor/bin/phpunit
'
