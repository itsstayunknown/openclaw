#!/usr/bin/env bash
# Daedalus evidence matrix for openclaw PR #225887 (node 26.14.0, host-side llwrap).
# Companion to vinny4820's independent container reproduction (PR comment 7803612365);
# same llwrap source, same allowlist class (state dir + /tmp + /dev + /proc),
# non-root, CapEff=0. Host-side (no container) on Daedalus i-0a899c96c3ca54458.
#
# Rows (fresh state dir per row; deterministic mock model on 127.0.0.1:$MOCK_PORT):
#   R1  /var/tmp landlock-denied, no temp env        -> FAIL, annotated message in agent-exec JSON envelope
#   R2  /var/tmp allowed (policy fix)                -> PASS (recovery)
#   R3  TMPDIR=/tmp (env fix)                        -> PASS (recovery)
#   R4  SQLITE_TMPDIR=/var/tmp + TMPDIR=/tmp         -> FAIL, message must name SQLITE_TMPDIR first
#   R5  SQLITE_TMPDIR=/tmp                           -> PASS (recovery)
set -u
BASE=${BASE:-/home/np-stockholm-build}
EV=$BASE/evidence-run
OC=$BASE/oc-fork
NODE=${NODE:-$BASE/node-v26.14.0-linux-x64/bin/node}
LLWRAP=$EV/llwrap
RAW=$EV/raw-daedalus
MOCK_PORT=${MOCK_PORT:-18185}
mkdir -p "$RAW"
{
  echo "matrix: daedalus-i-0a899c96c3ca54458 $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "commit: $(cd "$OC" && git log -1 --format=%H)"
  echo "node: $($NODE -p 'process.version + " sqlite:" + process.versions.sqlite')"
  echo "llwrap_sha256: $(sha256sum "$LLWRAP" | cut -d' ' -f1)"
  echo "row rc legend: 0=pass 1=fail"
} > "$RAW/manifest.txt"

run_row() { # id paths mode [env assignments...]
  local id=$1 paths=$2 mode=$3; shift 3
  local S=$EV/states/$id
  mkdir -p "$S/home/.cache" "$S/home/.local/share" "$S/home/.config" "$S/xdg"
  local ENV="HOME=$S/home OPENCLAW_STATE_DIR=$S NODE_COMPILE_CACHE=$S/ncache XDG_DATA_HOME=$S/xdg OPENCLAW_CONFIG_PATH=$EV/openclaw.json"
  local CMD
  if [ "$mode" = exec ]; then
    CMD="agent exec --config $EV/openclaw.json --message-file $EV/TASK.md --timeout 240 --json"
  else
    CMD="agent --local --agent main --message-file $EV/TASK.md --thinking off --timeout 240 --json"
  fi
  local rc=99
  ( cd "$OC" && "$LLWRAP" "$paths" -- env $ENV "$@" "$NODE" --import ./scripts/tsx.mjs openclaw.mjs $CMD \
      > "$RAW/$id.json" 2> "$RAW/$id.stderr" )
  rc=$?
  echo "ROW $id mode=$mode paths=$paths rc=$rc" >> "$RAW/manifest.txt"
  echo "row $id: mode=$mode rc=$rc"
}

run_row r1 "$EV/states/r1:/tmp:/dev:/proc"            exec
run_row r2 "$EV/states/r2:/tmp:/dev:/proc:/var/tmp"   local
run_row r3 "$EV/states/r3:/tmp:/dev:/proc"            local TMPDIR=/tmp
run_row r4 "$EV/states/r4:/tmp:/dev:/proc"            exec SQLITE_TMPDIR=/var/tmp TMPDIR=/tmp
run_row r5 "$EV/states/r5:/tmp:/dev:/proc"            local SQLITE_TMPDIR=/tmp
echo MATRIX-DONE
