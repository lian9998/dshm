#!/usr/bin/env bash
# Patch Node's generated out/Makefile after configure.
#
# Why: the default `cmd_alink_thin` expands every object path on the `ar` command
# line. For V8/OpenSSL archives that exceeds the kernel's per-argument limit and
# make dies with `printf: Argument list too long`. Use GNU make's $(file ...) to
# write an @response file instead; GNU ar accepts `@file`.
#
# This MUST run after configure and before make. Node's generated Makefile has no
# GYPFILES rule, so editing a .gyp does not regenerate it.
#
# ASCII only. Idempotent. Usage: bash fix-generated-makefiles.sh <node-source-dir>
set -euo pipefail

SRC="${1:?usage: $0 <node-source-dir>}"
MAKEFILE="${SRC}/out/Makefile"

if [ ! -f "${MAKEFILE}" ]; then
  echo "ERROR: ${MAKEFILE} not found; run configure first" >&2
  exit 1
fi

python3 - "${MAKEFILE}" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
new = ("cmd_alink_thin = $(file >$@.rsp,$(filter %.o,$^)) "
       "rm -f $@ && $(AR.$(TOOLSET)) crs $@ @$@.rsp")
old = "cmd_alink_thin = rm -f $@ && $(AR.$(TOOLSET)) crs $@ $(filter %.o,$^)"

if new in text:
    print("generated Makefile: archive recipe already patched")
elif old in text:
    path.write_text(text.replace(old, new, 1), encoding="utf-8")
    print("generated Makefile: patched cmd_alink_thin to use an @response file")
else:
    line = next((l for l in text.splitlines() if l.startswith("cmd_alink_thin")), "<missing>")
    print("WARNING: cmd_alink_thin layout changed; not patched:", file=sys.stderr)
    print("  " + line, file=sys.stderr)
    sys.exit(2)
PY
