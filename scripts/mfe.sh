#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
cmd="${1:-}"
shift || true
case "$cmd" in
  setup) bash scripts/setup.sh "$@" ;;
  generate) node scripts/generate.mjs "$@" ;;
  a) bash scripts/variant-a.sh "$@" ;;
  a2) bash scripts/variant-a2.sh "$@" ;;
  b) bash scripts/variant-b.sh "$@" ;;
  c) bash scripts/variant-c.sh "$@" ;;
  hybrid) bash scripts/variant-hybrid.sh "$@" ;;
  trust) bash scripts/trust-ca.sh "$@" ;;
  check-node) node scripts/check-node.mjs "$@" ;;
  verify) node scripts/verify.mjs "$@" ;;
  bench) node scripts/bench.mjs "$@" ;;
  add-feature) bash scripts/add-feature.sh "$@" ;;
  remove-feature) bash scripts/remove-feature.sh "$@" ;;
  *)
    cat <<'EOF'
usage: ./scripts/mfe.sh <command>

  setup
  generate
  a start [--no-wait] <feature|all>
  a2 start|stop|status <feature|all>
  b probe|start|stop|down|status ...
  c start|stop|down|status|logs
  hybrid start|stop [feature|all]
  trust
  check-node --agree
  verify [--http-only] [feature ...]
  bench [--only a|b|add]
  add-feature <name> <index>
  remove-feature <name>
EOF
    exit 2
    ;;
esac
