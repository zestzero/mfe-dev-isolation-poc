#!/usr/bin/env bash
# One compose project per feature worktree, plus a shared Caddy container.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

usage() {
  echo "usage: variant-b.sh probe" >&2
  echo "       variant-b.sh start <feature|all>" >&2
  echo "       variant-b.sh stop <feature|all>" >&2
  echo "       variant-b.sh down <feature|all>   # stop and remove feature volumes" >&2
  echo "       variant-b.sh status" >&2
  exit 2
}

require_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "docker CLI is not installed" >&2
    exit 1
  fi
  docker version >/dev/null
  export NPM_CACHE="${NPM_CACHE:-$(npm config get cache)}"
  if [[ ! -d "$NPM_CACHE" ]]; then
    echo "npm cache $NPM_CACHE is missing. Run ./scripts/mfe.sh setup so containers can npm ci --offline." >&2
    exit 1
  fi
}

features() {
  if [[ "${1:-}" == "all" || -z "${1:-}" ]]; then
    node scripts/generate.mjs --list-features
  else
    printf '%s\n' "$1"
  fi
}

edge() {
  docker compose -f "$ROOT/variant-b/docker-compose.edge.yml" "$@"
}

feature_compose() {
  local feature="$1"
  shift
  docker compose -p "mfe-${feature}" -f "$ROOT/generated/compose/${feature}.yml" "$@"
}

cmd="${1:-}"
shift || true
case "$cmd" in
  probe)
    require_docker
    docker version
    docker compose version
    ;;
  start)
    require_docker
    target="${1:-}"
    [[ -n "$target" ]] || usage
    node scripts/generate.mjs >/dev/null
    edge up -d
    while IFS= read -r feature; do
      feature_compose "$feature" up -d
    done < <(features "$target")
    ;;
  stop)
    require_docker
    target="${1:-}"
    [[ -n "$target" ]] || usage
    while IFS= read -r feature; do
      feature_compose "$feature" stop
    done < <(features "$target")
    if [[ "$target" == "all" ]]; then
      edge stop
    fi
    ;;
  down)
    require_docker
    target="${1:-}"
    [[ -n "$target" ]] || usage
    while IFS= read -r feature; do
      feature_compose "$feature" down -v
    done < <(features "$target")
    if [[ "$target" == "all" ]]; then
      edge down -v
    fi
    ;;
  status)
    require_docker
    docker compose -f "$ROOT/variant-b/docker-compose.edge.yml" ps
    while IFS= read -r feature; do
      feature_compose "$feature" ps
    done < <(node scripts/generate.mjs --list-features)
    ;;
  *)
    usage
    ;;
esac
