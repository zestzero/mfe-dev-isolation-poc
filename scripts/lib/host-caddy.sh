# Host Caddy. Callers set ROOT, RUN, and CADDY.
start_caddy() {
  if [[ ! -x "$CADDY" ]]; then
    bash "$ROOT/scripts/install-caddy.sh"
  fi
  if [[ -f "$RUN/caddy.pid" ]] && kill -0 "$(cat "$RUN/caddy.pid")" 2>/dev/null; then
    "$CADDY" reload --config "$ROOT/generated/Caddyfile" --force || \
      sudo -n -E "$CADDY" reload --config "$ROOT/generated/Caddyfile" --force
    return 0
  fi
  rm -f "$RUN/caddy.pid"
  export XDG_DATA_HOME="$ROOT/.caddy-data"
  export XDG_CONFIG_HOME="$ROOT/.caddy-config"
  if "$CADDY" start --config "$ROOT/generated/Caddyfile" --pidfile "$RUN/caddy.pid"; then
    return 0
  fi
  echo "caddy did not bind as the current user; retrying with sudo" >&2
  sudo -n -E "$CADDY" start --config "$ROOT/generated/Caddyfile" --pidfile "$RUN/caddy.pid"
}

stop_caddy() {
  export XDG_DATA_HOME="$ROOT/.caddy-data"
  export XDG_CONFIG_HOME="$ROOT/.caddy-config"
  if [[ -x "$CADDY" ]]; then
    "$CADDY" stop --config "$ROOT/generated/Caddyfile" || \
      sudo -n -E "$CADDY" stop --config "$ROOT/generated/Caddyfile" || true
  fi
  if [[ -f "$RUN/caddy.pid" ]]; then
    local pid
    pid="$(cat "$RUN/caddy.pid")"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  fi
  rm -f "$RUN/caddy.pid"
}
