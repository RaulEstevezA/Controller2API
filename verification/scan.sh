#!/bin/sh
# Starts the API of a verification project in a container and scans it with OWASP ZAP (decision 29): an API scan
# that reads openapi.json, calls every operation it describes, and reports what it finds. Any warning fails the scan,
# except what zap_check.py allows, each with its reason (and the rules zap-rules.tsv ignores).
#
# The controllers of the minimal application are built by the user (TODO in the code). For the scan they are built
# with nothing behind them, so each call that reaches one is answered as an unexpected error: the scan sees the
# layer's own answers (401, 400, 413, 404 and 500 without details), which is what it checks.
#
# Usage: verification/scan.sh <project folder>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
folder=$(cd "$1" && pwd)
framework=$(cat "$folder/.framework")
id=$(basename "$folder" | tr -c 'a-zA-Z0-9-\n' '-')
network=controller2api-scan
api=c2a-api-$id
secret=scan-secret-with-at-least-32-bytes!!

# The controllers built with nothing behind them, where the minimal application leaves a TODO that stops it
case $framework in
  express)
    sed -i.bak -E "s/throw new Error\('Build ([A-Za-z]+) in [^']*'\)/return {} as \1/" "$folder/src/main.ts" ;;
  nestjs)
    sed -i.bak -E "s/throw new Error\('Build ([A-Za-z]+) \([^)]*\) in [^']*'\)/return {} as \1/" "$folder/src/app.module.ts" ;;
  symfony)
    # Each controller registered without its arguments: the container compiles, and a call that reaches it fails
    sed -i.bak -E 's/^(    [A-Za-z0-9_\\]+Controller): ~$/\1: { autowire: false, arguments: [] }/' "$folder/config/packages/controller2api.yaml" ;;
  springBoot)
    beans=$(find "$folder/src/main/java" -name ControllerBeans.java)
    # Each bean takes nothing and is built with nulls: Spring then needs none of the services
    perl -0pi.bak -e 's/(\w+ \w+)\(([^)]*)\) \{\n(\s+)return new (\w+)\(([^)]*)\);/my ($m,$p,$s,$c,$a)=($1,$2,$3,$4,$5); my $n = $a eq "" ? "" : join(", ", map {"null"} split(\/,\/, $a)); "$m() {\n${s}return new $c($n);"/ge' "$beans" ;;
esac

case $framework in
  fastapi)
    image=python:3.12-slim port=8000 cache=controller2api-pip:/root/.cache/pip
    start='pip install -q --root-user-action=ignore -r requirements-dev.txt && exec uvicorn main:app --host 0.0.0.0 --port 8000' ;;
  djangoRest)
    image=python:3.12-slim port=8000 cache=controller2api-pip:/root/.cache/pip
    start='pip install -q --root-user-action=ignore -r requirements-dev.txt && exec gunicorn config.wsgi -b 0.0.0.0:8000' ;;
  express)
    image=node:24-slim port=3000 cache=controller2api-npm:/root/.npm
    start='npm install --no-fund --loglevel=error && exec npx tsx src/main.ts' ;;
  nestjs)
    image=node:24-slim port=3000 cache=controller2api-npm:/root/.npm
    start='npm install --no-fund --loglevel=error && npm run build && exec node dist/main.js' ;;
  springBoot)
    image=maven:3.9-eclipse-temurin-21 port=8080 cache=controller2api-m2:/root/.m2
    start='mvn -B -q -DskipTests package && exec java -jar $(ls target/*.jar | grep -v original | head -1)' ;;
  aspnetCore)
    image=mcr.microsoft.com/dotnet/sdk:10.0 port=8080 cache=controller2api-nuget:/root/.nuget
    start='exec dotnet run -c Release --project $(dirname $(ls src/*/*.csproj | head -1))' ;;
  laravel)
    image=composer:2 port=8000 cache=controller2api-composer:/tmp/cache
    start='composer install -q --no-interaction --no-progress --no-dev && exec php -S 0.0.0.0:8000 -t public' ;;
  symfony)
    image=composer:2 port=8000 cache=controller2api-composer:/tmp/cache
    start='composer install -q --no-interaction --no-progress --no-dev && exec php -S 0.0.0.0:8000 -t public' ;;
  *) echo "No way to start $framework" >&2; exit 1 ;;
esac

docker network create "$network" > /dev/null 2>&1 || true
docker rm -f "$api" > /dev/null 2>&1 || true
cleanup() { docker rm -f "$api" > /dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$api" --network "$network" --network-alias api -v "$cache" -v "$folder:/app" -w /app \
  -e PORT=$port -e ASPNETCORE_URLS=http://0.0.0.0:$port -e COMPOSER_CACHE_DIR=/tmp/cache \
  -e API_KEYS=scan-key -e JWT_SECRET=$secret -e DJANGO_SECRET_KEY=$secret -e ALLOWED_HOSTS=api \
  -e APP_ENV=prod -e APP_DEBUG=0 -e APP_SECRET=$secret -e APP_KEY=base64:c2Nhbi1rZXktd2l0aC0zMi1ieXRlcy1hdC1sZWFzdCE= \
  -e LOG_CHANNEL=stderr -e CACHE_STORE=array \
  "$image" sh -c "$start" > /dev/null

# Wait until the API answers anything, for ten minutes at most (the first run downloads its dependencies)
tries=0
until docker run --rm --network "$network" curlimages/curl:8.11.1 -s -o /dev/null --max-time 5 "http://api:$port/" 2> /dev/null; do
  tries=$((tries + 1))
  if [ $tries -gt 120 ] || [ "$(docker inspect -f '{{.State.Running}}' "$api" 2> /dev/null)" != true ]; then
    echo "The API did not start:" >&2
    docker logs "$api" 2>&1 | tail -40 >&2
    exit 1
  fi
  sleep 5
done

# The scan calls as a caller with every role, so it gets past the authentication to the bodies and the errors
token=$(python3 "$here/token.py" "$secret" admin librarian)
replace() {
  echo "-config replacer.full_list($1).description=$2 -config replacer.full_list($1).enabled=true" \
    "-config replacer.full_list($1).matchtype=REQ_HEADER -config replacer.full_list($1).matchstr=$2" \
    "-config replacer.full_list($1).regex=false -config replacer.full_list($1).replacement=$3"
}
cp "$here/zap-rules.tsv" "$folder/.zap-rules.tsv"
docker pull -q zaproxy/zap-stable > /dev/null
rm -f "$folder/.zap-report.json"
# ZAP's own verdict counts every warning; zap_check.py reads its report and allows only what is expected
docker run --rm --network "$network" -v "$folder:/zap/wrk:rw" zaproxy/zap-stable \
  zap-api-scan.py -t /zap/wrk/openapi.json -f openapi -O "http://api:$port" -c .zap-rules.tsv -r .zap-report.html \
  -J .zap-report.json -l WARN \
  -z "$(replace 0 X-API-Key scan-key) $(replace 1 Authorization "Bearer%20$token" | sed 's/%20/ /')" || true
[ -f "$folder/.zap-report.json" ] || { echo "ZAP wrote no report" >&2; exit 1; }
python3 "$here/zap_check.py" "$folder/.zap-report.json" "$here/zap-rules.tsv"
