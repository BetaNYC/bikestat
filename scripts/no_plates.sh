#!/usr/bin/env bash
# Last guard before anything is saved or published: no plate columns in any file under these folders, in upper or
# lower case. It looks for a column's name (plate_id, REG_PLATE_NUM), so a sentence with the word "plate" is fine.
set -euo pipefail
export LC_ALL=C
for folder in "$@"; do test -d "$folder"; done
found=$(grep -rliE -e '(^|[^[:alpha:]])plate_' -e '_plate([^[:alpha:]]|$)' -e 'reg_state' -e 'licen[sc]e_?plate' "$@" || test $? -eq 1)
# the first line of a CSV file is all column names
found+=$(find "$@" -iname '*.csv' -exec sh -c 'for f; do head -n 1 "$f" | grep -qiE "(^|[^[:alpha:]])plate" && echo " $f"; done; true' _ {} +)
if [ -n "$found" ]; then
  echo "plate column found in: $found" >&2
  exit 1
fi
