#!/usr/bin/env bash
# Host dev servers, one Node version per app via mise. Same Caddy and ports as variant A.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
RUN="$ROOT/.run"
mkdir -p "$RUN"
CADDY="$ROOT/bin/caddy"
export PATH="${HOME}/.local/bin:${PATH}"
export MISE_IDIOMATIC_VERSION_FILE_ENABLE_TOOLS=node
# shellcheck source=lib/host-caddy.sh
source "$ROOT/scripts/lib/host-caddy.sh"

usage() {
  echo "usage: variant-a2.sh start [--no-wait] <feature|all>" >&2
  echo "       variant-a2.sh stop <feature|all>" >&2
  echo "       variant-a2.sh status" >&2
  exit 2
}

require_mise() {
  if ! command -v mise >/dev/null 2>&1; then
    echo "mise is not installed. Run ./scripts/install-mise.sh" >&2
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

port_open() {
  curl -s -o /dev/null --max-time 0.4 "http://127.0.0.1:${1}/"
}

start_app() {
  local feature="$1" id="$2" port="$3" dir="$4"
  local pidfile="$RUN/${feature}-${id}.pid"
  local log="$RUN/${feature}-${id}.log"
  local version
  version="$(tr -d '[:space:]' < "$dir/.node-version")"
  if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "already running ${feature} ${id} pid $(cat "$pidfile")"
    return 0
  fi
  rm -f "$pidfile"
  if port_open "$port"; then
    echo "port ${port} is already in use (${feature} ${id})" >&2
    exit 1
  fi
  if [[ ! -x "$dir/node_modules/.bin/vite" ]]; then
    echo "missing node_modules in ${dir}; run ./scripts/mfe.sh setup" >&2
    exit 1
  fi
  mise exec "node@${version}" -- node "$ROOT/scripts/check-node.mjs" --running "$dir"
  pushd "$dir" >/dev/null
  setsid mise exec "node@${version}" -- npm run dev >"$log" 2>&1 < /dev/null &
  echo $! > "$pidfile"
  popd >/dev/null
  echo "started ${feature} ${id} node ${version} pid $(cat "$pidfile") port ${port}"
}

stop_app() {
  local feature="$1" id="$2"
  local pidfile="$RUN/${feature}-${id}.pid"
  if [[ ! -f "$pidfile" ]]; then
    return 0
  fi
  local pid
  pid="$(cat "$pidfile")"
  if kill -0 "$pid" 2>/dev/null; then
    kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    local _try
    for _try in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.2
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 -- -"$pid" 2>/dev/null || kill -9 "$pid" 2>/dev/null || true
    fi
  fi
  rm -f "$pidfile"
  echo "stopped ${feature} ${id}"
}

wait_http() {
  local timeout="$1"
  shift
  local start now
  start="$(date +%s)"
  while true; do
    if node scripts/verify.mjs --http-only "$@"; then
      return 0
    fi
    now="$(date +%s)"
    if (( now - start >= timeout )); then
      echo "timed out waiting for $*" >&2
      tail -n 40 "$RUN"/*.log >&2 || true
      return 1
    fi
    sleep 0.5
  done
}

cmd="${1:-}"
shift || true
case "$cmd" in
  start)
    require_mise
    wait_flag=1
    if [[ "${1:-}" == "--no-wait" ]]; then
      wait_flag=0
      shift
    fi
    target="${1:-}"
    [[ -n "$target" ]] || usage
    node scripts/generate.mjs >/dev/null
    node scripts/check-node.mjs --agree >/dev/null
    start_caddy
    while IFS= read -r feature; do
      while IFS=$'\t' read -r id port _domain _origin dir; do
        start_app "$feature" "$id" "$port" "$dir"
      done < <(node scripts/generate.mjs --list "$feature")
    done < <(features "$target")
    if [[ "$wait_flag" == "1" ]]; then
      if [[ "$target" == "all" ]]; then
        mapfile -t names < <(node scripts/generate.mjs --list-features)
        wait_http 180 "${names[@]}"
      else
        wait_http 180 "$target"
      fi
    fi
    ;;
  stop)
    target="${1:-}"
    [[ -n "$target" ]] || usage
    while IFS= read -r feature; do
      while IFS=$'\t' read -r id _port _domain _origin _dir; do
        stop_app "$feature" "$id"
      done < <(node scripts/generate.mjs --list "$feature")
    done < <(features "$target")
    if [[ "$target" == "all" ]]; then
      stop_caddy
    fi
    ;;
  status)
    require_mise
    if [[ -f "$RUN/caddy.pid" ]] && kill -0 "$(cat "$RUN/caddy.pid")" 2>/dev/null; then
      echo "caddy pid $(cat "$RUN/caddy.pid")"
    else
      echo "caddy down"
    fi
    while IFS= read -r feature; do
      while IFS=$'\t' read -r id port domain _origin dir; do
        pidfile="$RUN/${feature}-${id}.pid"
        state="down"
        pid="-"
        version="$(tr -d '[:space:]' < "$dir/.node-version")"
        running="$(mise exec "node@${version}" -- node -p process.versions.node 2>/dev/null || echo missing)"
        if [[ -f "$pidfile" ]] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
          state="up"
          pid="$(cat "$pidfile")"
        fi
        code="$(curl -k -s -o /dev/null -w "%{http_code}" --max-time 2 "https://${domain}/" || echo 000)"
        printf '%s %s %s node=%s pid=%s port=%s https=%s\n' "$state" "$feature" "$id" "$running" "$pid" "$port" "$code"
      done < <(node scripts/generate.mjs --list "$feature")
    done < <(node scripts/generate.mjs --list-features)
    ;;
  *)
    usage
    ;;
esac
