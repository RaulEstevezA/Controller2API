#!/bin/sh
# Writes every verification scenario and every chain (or those whose id starts with $1) and runs each one with the
# real tools of its framework in a clean Docker container: build, tests, and an audit of the dependencies
# (decision 29). One scenario per framework and every chain are then started and scanned with OWASP ZAP (scan.sh);
# SCAN=all scans every project, SCAN=none none. Prints one line per project and fails when any of them does.
#
# Usage: verification/run.sh [id-prefix]
set -u
here=$(cd "$(dirname "$0")" && pwd)
prefix=${1:-}
node "$here/generate.mjs" "$prefix" > /dev/null || exit 1
node "$here/chain.mjs" "$prefix" > /dev/null || exit 1
scan=${SCAN:-usual}
failed=0
for folder in "$here"/.work/"$prefix"*/; do
  folder=${folder%/}
  id=$(basename "$folder")
  [ -f "$folder/.framework" ] || continue
  framework=$(cat "$folder/.framework")
  log="$folder/.verification.log"
  if ! sh "$here/runners/$framework.sh" "$folder" > "$log" 2>&1; then
    echo "FAILED  $id (see $log)"
    failed=1
    continue
  fi
  case "$scan:$id" in
    all:* | usual:*-jwt-rules | usual:chain-*)
      if sh "$here/scan.sh" "$folder" >> "$log" 2>&1; then
        echo "ok      $id (scanned)"
      else
        echo "FAILED  $id: the scan (see $log)"
        failed=1
      fi ;;
    *) echo "ok      $id" ;;
  esac
done
exit $failed
