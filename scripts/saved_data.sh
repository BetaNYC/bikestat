#!/usr/bin/env bash
# The built data, kept in this repository's release named "data": unlike a cache, a release does not expire.
#
#   scripts/saved_data.sh save <name> <folder>   pack the folder as <name>-<time>.tar.gz and add it to the release
#   scripts/saved_data.sh get  <name> <folder>   unpack the newest <name> into the folder; exit 3 if there is none
#
# A new file is added before an old one goes, so there is always a good one. The newest five are kept.
# Needs gh, signed in (GH_TOKEN and GH_REPO in a workflow).
set -euo pipefail
do=$1 name=$2 folder=$3
RELEASE=data KEEP=5
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# The saved files of this name, oldest first (the time is in the name). Fails when GitHub does not answer; prints
# nothing when there is no release yet.
saved() {
  gh release view "$RELEASE" --json assets --jq '.assets[] | select(.state == "uploaded") | .name' > "$tmp/names" 2> "$tmp/error" || {
    grep -qi "release not found" "$tmp/error" || { cat "$tmp/error" >&2; return 1; }
  }
  { grep -E "^$name-[0-9]{8}T[0-9]{6}Z\.tar\.gz$" "$tmp/names" || true; } | sort
}

case $do in
  save)
    test -n "$(ls -A "$folder")"
    file="$tmp/$name-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
    tar czf "$file" -C "$folder" .
    before=$(saved)
    gh release view "$RELEASE" > /dev/null 2>&1 || gh release create "$RELEASE" --latest=false --title "Saved data (made by the data workflow)" --notes \
      "What the site is published with. Not a version of the site. The newest site-data file is what the next publish uses. Sources, licenses and what BetaNYC changed: see README. The ghost bikes are © OpenStreetMap contributors, under the ODbL."
    gh release upload "$RELEASE" "$file"
    { echo "$before"; basename "$file"; } | sed '/^$/d' | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
      gh release delete-asset "$RELEASE" "$old" --yes
    done
    echo "saved $(basename "$file")"
    ;;
  get)
    newest=$(saved | tail -n 1)
    test -n "$newest" || { echo "no saved $name yet" >&2; exit 3; }
    gh release download "$RELEASE" -p "$newest" -D "$tmp"
    mkdir -p "$folder"
    tar xzf "$tmp/$newest" -C "$folder"
    echo "$newest"
    ;;
  *) echo "save or get, not $do" >&2; exit 2 ;;
esac
