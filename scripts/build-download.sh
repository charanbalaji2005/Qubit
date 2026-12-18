#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
cp download/index.html apps/desktop/public/logo.png dist/
cd dist
base=https://github.com/charanbalaji2005/Qubit/releases/download/windows-0.1.0-r2
curl -fsSL --retry 3 "$base/Qubit-Setup.exe" -o Qubit-Setup.exe
curl -fsSL --retry 3 "$base/SHA256SUMS" -o SHA256SUMS
sha256sum --check SHA256SUMS
