#!/bin/sh
set -eu
umask 077
mkdir -p "$CODEX_HOME/skills" "$CODEX_PROJECTS_ROOT"
for skill in /opt/forma/skills/*; do
  name="$(basename "$skill")"
  if [ ! -e "$CODEX_HOME/skills/$name" ]; then cp -R "$skill" "$CODEX_HOME/skills/$name"; fi
done
if [ ! -e "$CODEX_PROJECTS_ROOT/AGENTS.md" ]; then cp /opt/forma/AGENTS.md "$CODEX_PROJECTS_ROOT/AGENTS.md"; fi
if [ ! -e "$CODEX_PROJECTS_ROOT/demo" ]; then
  mkdir -p "$CODEX_PROJECTS_ROOT/demo"
  cp /opt/forma/box.glb "$CODEX_PROJECTS_ROOT/demo/box.glb"
fi
node /app/lib/provider.js --apply-env
exec "$@"
