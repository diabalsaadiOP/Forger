#!/usr/bin/env bash
# Runs backend (NestJS, :4000) and frontend (Next.js, :3000) in dev mode.
# Ctrl+C stops both.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Install deps on first run.
[[ -d "$ROOT/backend/node_modules" ]]  || (cd "$ROOT/backend"  && npm install --legacy-peer-deps)
[[ -d "$ROOT/frontend/node_modules" ]] || (cd "$ROOT/frontend" && npm install)

# Run a command in a dir, prefixing each output line with a colored label.
run() {
  local name=$1 color=$2 dir=$3; shift 3
  (cd "$dir" && exec "$@") 2>&1 | sed -u "s/^/\x1b[${color}m[${name}]\x1b[0m /" &
}

trap 'trap - INT TERM EXIT; kill 0' INT TERM EXIT

run backend  36 "$ROOT/backend"  npm run start:dev
run frontend 35 "$ROOT/frontend" npm run dev

echo "backend  → http://localhost:4000/api  (docs: /api/docs)"
echo "frontend → http://localhost:3000"
wait -n   # if either server exits, stop the other
