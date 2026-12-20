# Sourced only for an explicit Mac capture. Keep all failures advisory.
capture_warn() { echo "[boga] optional gate report unavailable: $*" >&2; }

capture_finish() {
  local status=$1 result=PASS end
  trap - EXIT
  set +e
  if [[ -n "${capture_start:-}" && -n "${capture_rows:-}" ]]; then
    end="$(boga_timing_now_ms)"
    [[ "$status" == 0 ]] || result=FAIL
    {
      printf 'Run started: %s\nCapture ID: %s\n' "$capture_stamp" "$capture_id" &&
      printf '%s' "$capture_rows" &&
      printf 'Run elapsed: %d.%03ds\nRun result: %s\n' "$(((end-capture_start)/1000))" "$(((end-capture_start)%1000))" "$result"
    } > "$capture_lock/summary" &&
      mv "$capture_lock/summary" "$capture_summary/summary.md" || capture_warn summary
  fi
  rm -f "$capture_lock/summary" "$capture_lock/started"
  rmdir "$capture_lock"
  exit "$status"
}

# Runtime guards own their signal handlers while a child group is live,
# and clear them when done. Reinstall ours at each lane boundary.
capture_traps() {
  trap 'capture_finish $?' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

capture_begin() {
  capture_summary="$REPO_ROOT/.test-ai-results"
  capture_lock="$REPO_ROOT/.boga-capture.lock"
  capture_reports="$REPO_ROOT/.boga-reports"
  # Contention drops detail, never queues a test behind another invocation.
  mkdir "$capture_lock" || return 1
  capture_traps
  [[ ! -L "$capture_summary" && ! -L "$capture_reports" ]] || return 1
  mkdir -p "$capture_summary" "$capture_reports" || return 1
  rm -f "$capture_summary/summary.md" || return 1
  # Only our own generated files. Never reuse an earlier lane's evidence.
  rm -f "$capture_reports"/*.xml "$capture_reports/lcov.info" || return 1
  capture_stamp="$(perl -MTime::HiRes=gettimeofday -MPOSIX=strftime -e '
    ($s,$us)=gettimeofday(); printf "%s.%06dZ",strftime("%Y-%m-%dT%H:%M:%S",gmtime($s)),$us')" || return 1
  capture_rows=
  capture_start="$(boga_timing_now_ms)"
}

capture_lane_start() {
  unset BOGA_JEST_REPORT BOGA_IOS_REPORT
  case "$1" in
    jest-*|sprites|handles|sync-infra) export BOGA_JEST_REPORT="$capture_reports/$1.xml" ;;
    groups-api-live) export BOGA_JEST_REPORT="$capture_reports/$1.*.xml" ;;
    ios-*) export BOGA_IOS_REPORT="$capture_reports/$1." ;;
  esac
  if [[ "$1" == jest-coverage ]]; then
    touch "$capture_lock/started" || capture_warn marker
  fi
}

capture_lane_end() {
  capture_traps
  local lane=$1 ms=$2 rc=$3 result=PASS line lcov
  [[ "$rc" == 0 ]] || result=FAIL
  printf -v line -- '- %s %s (%d.%03ds)\n' "$result" "$lane" "$((ms/1000))" "$((ms%1000))"
  capture_rows+="$line"
  if [[ "$lane" == jest-coverage ]]; then
    lcov="$REPO_ROOT/apps/mobile/coverage/lcov.info"
    [[ -f "$capture_lock/started" && "$lcov" -nt "$capture_lock/started" ]] &&
      cp "$lcov" "$capture_reports/lcov.info" || capture_warn LCOV
  fi
  if [[ -n "${BOGA_JEST_REPORT:-}" ]] && ! compgen -G "$BOGA_JEST_REPORT" >/dev/null; then
    capture_warn "$lane JUnit"
  elif [[ -n "${BOGA_IOS_REPORT:-}" ]] && ! compgen -G "$BOGA_IOS_REPORT*.xml" >/dev/null; then
    capture_warn "$lane JUnit"
  fi
  unset BOGA_JEST_REPORT BOGA_IOS_REPORT
}
