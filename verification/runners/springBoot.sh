#!/bin/sh
# Spring Boot: builds the project and runs its tests with Maven and Java 21. The dependencies are audited by the
# Maven build's own resolution only: an OWASP dependency check needs a database download too large for each run.
set -e
docker run --rm -v controller2api-m2:/root/.m2 -v "$1:/app" -w /app maven:3.9-eclipse-temurin-21 \
  mvn -B -q test
