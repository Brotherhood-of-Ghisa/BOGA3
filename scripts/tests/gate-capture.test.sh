#!/usr/bin/env bash
# Exercise the real dispatcher with a private registry and store. No uploads.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
mkdir scripts bin
cp "$root/boga" .
cp "$root"/scripts/{gate-capture,lane-timing,test-for,test-timings}.sh scripts/
cp "$root/scripts/triggers.tsv" scripts/
echo 'boga_require_slot_lease() { :; }' > scripts/worktree-lib.sh
touch scripts/java-env.sh
printf '#!/bin/sh\necho Darwin\n' > bin/uname
printf '#!/bin/sh\ntouch "$BOGA_CONFIG_ROOT/called"; exit 99\n' > bin/engine
chmod +x bin/*
export PATH="$tmp/bin:$PATH" BOGA_CONFIG_ROOT="$tmp" ENGINE_ATTEMPT_ID=fixture
unset CI BOGA_LANE_TIMING BOGA_TIMINGS_DIR ENGINE_GATE_CAPTURE
cat > scripts/lanes.tsv <<'LANES'
first	fast-static	none	no	.	test -n "$BOGA_GATE_RUN_ID" && test -z "${ENGINE_GATE_CAPTURE:-}"
red	fast-static	none	no	.	trap - EXIT HUP INT TERM; (exit 17)
never	fast-static	none	no	.	touch unexpected
solo	extra	none	no	.	test -z "${BOGA_GATE_RUN_ID:-}"
stop	extra	none	no	.	kill -TERM "$$"
android-fixture	extra	android	no	.	true
LANES
for lane in jest-full handles jest-sync jest-coverage sprites sync-infra; do
  printf '%s\textra\tnone\tno\t.\techo fresh > "$BOGA_JEST_REPORT"\n' "$lane" >> scripts/lanes.tsv
done
summary=.test-ai-results/summary.md
./boga test solo
./boga timings --days 1 | grep solo
export ENGINE_GATE_CAPTURE=fixture
./boga test --list >/dev/null
./boga test for boga >/dev/null
./boga test static --dry-run
./boga test android-fixture
CI=true ./boga test solo
BOGA_LANE_TIMING=0 ./boga test solo
[[ ! -e .test-ai-results && ! -e .boga-reports ]]
./boga test solo
grep -q '^- PASS solo (' "$summary"
rc=0
./boga test static || rc=$?
[[ $rc == 17 && ! -e unexpected ]]
grep -q '^Capture ID: fixture$' "$summary"
grep -q '^- PASS first (' "$summary"
grep -q '^- FAIL red (' "$summary"
grep -q '^Run result: FAIL' "$summary"
[[ "$(grep -c '^- ' "$summary")" == 2 ]]
mkdir .boga-capture.lock
ENGINE_GATE_CAPTURE=busy ./boga test solo
grep -q 'Capture ID: fixture' "$summary"
rmdir .boga-capture.lock
./boga test stop || rc=$?
[[ $rc == 143 && ! -e "$summary" && ! -e .boga-capture.lock ]]
mkdir -p apps/mobile/coverage
echo stale > apps/mobile/coverage/lcov.info
touch -t 200001010000 apps/mobile/coverage/lcov.info
for lane in jest-full handles jest-sync jest-coverage sprites sync-infra; do
  echo stale > .boga-reports/old.xml
  ./boga test "$lane"
  grep -q fresh ".boga-reports/$lane.xml"
  [[ ! -e .boga-reports/old.xml && ! -e .boga-reports/lcov.info ]]
done
# Simulate a concurrent writer that loses the lock. The owner exits before
# producing coverage and must not adopt the other run's fresh local report.
cat > scripts/lanes.tsv <<'LANES'
jest-coverage	extra	none	no	.	./coverage.sh
LANES
cat > coverage.sh <<'RUN'
#!/bin/bash
if [[ -z "${BOGA_JEST_REPORT:-}" ]]; then
  echo unrelated > apps/mobile/coverage/lcov.info
elif [[ "${WRITE_REPORT:-}" == yes ]]; then
  echo owned > .boga-capture.lock/lcov.info
else
  ENGINE_GATE_CAPTURE=concurrent ./boga test jest-coverage || exit 1
  exit 23
fi
RUN
chmod +x coverage.sh
./boga test jest-coverage || rc=$?
[[ $rc == 23 && ! -e .boga-reports/lcov.info ]]
grep -q unrelated apps/mobile/coverage/lcov.info
WRITE_REPORT=yes ./boga test jest-coverage
grep -q owned .boga-reports/lcov.info
cmp .boga-reports/lcov.info apps/mobile/coverage/lcov.info
source "$root/apps/mobile/scripts/maestro-ios-runtime.sh"
export BOGA_IOS_REPORT="$tmp/.boga-reports/ios-smoke."
for flow in one two one; do
  maestro_report_start
  touch -t 200001010000 "$report_marker"
  echo "$flow" > native.xml
  maestro_report_finish native.xml
done
maestro_report_start
touch -t 200001010000 native.xml
maestro_report_finish native.xml
set -- .boga-reports/ios-smoke.*.xml
[[ $# == 3 && ! -e called ]]
