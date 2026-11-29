#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
docker compose up -d --build
printf 'Forma: http://localhost:%s\n' "${FORMA_PORT:-10020}"
