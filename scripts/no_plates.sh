#!/usr/bin/env bash
# Last guard before anything is saved or published: no plate columns in any file under these folders.
set -euo pipefail
for folder in "$@"; do test -d "$folder"; done
if found=$(grep -rl -e reg_plate_num -e reg_state_cd "$@"); then
  echo "plate column found in: $found" >&2
  exit 1
fi
