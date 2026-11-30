#!/usr/bin/env bash
# Host processes for apps on this machine's Node. Containers for the rest.
# Host Caddy routes every domain, including published container ports.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
RUN="$ROOT/.run"
mkdir -p "$RUN"
CADDY="$ROOT/bin/caddy"
FILE="$ROOT/generated/compose/all.yml"
export XDG_DATA_HOME="$ROOT/.caddy-data"
export XDG_CONFIG_HOME="$ROOT/.caddy-config"
# shellcheck source=lib/host-caddy.sh
source "$ROOT/scripts/lib/host-caddy.sh"

host_node() {
  node -p "process.versions.node"
}

mismatched_services() {
  local want="$1"
  node --input-type=module -e '
    import { featurePlan, loadConfig } from "./scripts/lib/plan.mjs";
    const host = process.argv[1];
    const only = process.argv[2];
    for (const feature of featurePlan(loadConfig())) {
      if (only !== "all" && feature.name !== only) continue;
      for (const app of feature.apps) {
        if (app.node !== host) console.log(`${feature.name}-${app.id}`);
      }
    }
  ' "$(host_node)" "$want"
}

matched_rows() {
  local want="$1"
  node --input-type=module -e '
    import path from "node:path";
    import { appDir, featurePlan, loadConfig, repoRoot } from "./scripts/lib/plan.mjs";
    const host = process.argv[1];
    const only = process.argv[2];
    const root = repoRoot();
    for (const feature of featurePlan(loadConfig())) {
      if (only !== "all" && feature.name !== only) continue;
      for (const app of feature.apps) {
        if (app.node === host) {
          console.log([feature.name, app.id, String(app.port), appDir(root, feature.name, app.id)].join("\t"));
        }
      }
    }
  ' "$(host_node)" "$want"
}

require_docker() {
  docker version >/dev/null
  export NPM_CACHE="${NPM_CACHE:-$(npm config get cache)}"
}

start_host_app() {
  local feature="$1" id="$2" port="$3" dir="$4"
  local pidfile="$RUN/${feature}-${id}.pid"
  local log="$RUN/${feature}-${id}.log"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "already running host ${feature} ${id}"
    return 0
  fi
  rm -f "$pidfile"
  node "$ROOT/scripts/check-node.mjs" --running "$dir"
  pushd "$dir" >/dev/null
  setsid npm run dev >"$log" 2>&1 < /dev/null &
  echo $! > "$pidfile"
  popd >/dev/null
  echo "started host ${feature} ${id} node $(host_node) port ${port}"
}

stop_host_app() {
  local feature="$1" id="$2"
  local pidfile="$RUN/${feature}-${id}.pid"
  [[ -f "$pidfile" ]] || return 0
  local pid
  pid="$(cat "$pidfile")"
  if kill -0 "$pid" 2>/dev/null; then
    kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
  fi
  rm -f "$pidfile"
}

cmd="${1:-}"
shift || true
target="${1:-all}"

case "$cmd" in
  start)
    require_docker
    node scripts/generate.mjs >/dev/null
    start_caddy
    mapfile -t services < <(mismatched_services "$target")
    if ((${#services[@]} > 0)); then
      docker compose -p mfe -f "$FILE" up -d "${services[@]}"
    fi
    while IFS=$'\t' read -r feature id port dir; do
      [[ -n "$feature" ]] || continue
      start_host_app "$feature" "$id" "$port" "$dir"
    done < <(matched_rows "$target")
    ;;
  stop)
    while IFS=$'\t' read -r feature id _port _dir; do
      [[ -n "$feature" ]] || continue
      stop_host_app "$feature" "$id"
    done < <(matched_rows "$target")
    mapfile -t services < <(mismatched_services "$target")
    if ((${#services[@]} > 0)); then
      docker compose -p mfe -f "$FILE" stop "${services[@]}"
    fi
    if [[ "$target" == "all" ]]; then
      stop_caddy
    fi
    ;;
  *)
    echo "usage: variant-hybrid.sh start|stop [feature|all]" >&2
    exit 2
    ;;
esac
