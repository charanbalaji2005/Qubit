#!/usr/bin/env bash
# Builds the static website served on Render: copies website/ (landing page,
# assets and docs/ when present) to dist/ and checks the required files.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist
cp -R website/. dist/
for f in index.html styles.css main.js assets/logo.png assets/favicon.png assets/shots/split.webp; do
  test -s "dist/$f" || { echo "missing dist/$f" >&2; exit 1; }
done
echo "website built: $(find dist -type f | wc -l) files, $(du -sh dist | cut -f1)"
