#!/usr/bin/env bash
# Packages Ri on a Windows runner: `pnpm desktop:package` with the given arguments, letting one
# known crash through. Node on Windows sometimes aborts while it exits, after the script's work is
# done, with libuv's "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)" in src\win\async.c
# (nodejs/node#56645, open). It failed the first release run of 0.1.4 and of 0.1.5, each time
# after the installer was written, and a re-run of the same commit passed.
#
# The crash passes only when packaging printed its last lines first: "Desktop output:" and the
# closing line. Any other failure, or that crash before then, still fails the step, and the
# workflow checks the installer exists next.
set -uo pipefail

log="$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/desktop-package.XXXXXX")"
pnpm desktop:package "$@" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}

if [ "$status" -ne 0 ] \
  && grep -q 'UV_HANDLE_CLOSING' "$log" \
  && grep -q '^Desktop output: ' "$log" \
  && grep -Eq '^(Local unsigned build\. This is not a published release\.|Artifacts built\. )' "$log"; then
  echo "::warning::Node aborted while exiting, after packaging finished (nodejs/node#56645). The installer is checked next."
  status=0
fi
rm -f "$log"
exit "$status"
