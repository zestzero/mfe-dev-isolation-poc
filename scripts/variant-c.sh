#!/usr/bin/env bash
# One Compose project for every app. Images follow each app's Node version.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
FILE="$ROOT/generated/compose/all.yml"

require_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "docker CLI is not installed" >&2
    exit 1
  fi
  docker version >/dev/null
  export NPM_CACHE="${NPM_CACHE:-$(npm config get cache)}"
}

compose() {
  docker compose -p mfe -f "$FILE" "$@"
}

cmd="${1:-}"
shift || true
case "$cmd" in
  start)
    require_docker
    node scripts/generate.mjs >/dev/null
    compose up -d "$@"
    ;;
  stop)
    require_docker
    compose stop "$@"
    ;;
  down)
    require_docker
    compose down -v "$@"
    ;;
  status)
    require_docker
    compose ps --format json
    ;;
  logs)
    require_docker
    compose logs --tail 80 "$@"
    ;;
  *)
    echo "usage: variant-c.sh start|stop|down|status|logs [service...]" >&2
    exit 2
    ;;
esac
