#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
version="$(node -p 'require("./extension/manifest.json").version')"
archive="results/paper-rename-$version.zip"
mkdir -p results
if [ -e "$archive" ]; then
  echo "Archive already exists: $archive" >&2
  exit 1
fi
zip -X -q "$archive" extension/manifest.json extension/*.mjs extension/*.js \
  extension/*.html extension/*.css extension/*.png extension/*.svg
unzip -tq "$archive"
printf '%s\n' "$archive"
