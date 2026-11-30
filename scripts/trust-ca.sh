#!/usr/bin/env bash
# Trust Caddy's local root CA so browsers stop warning on https://*.localhost.
# Caddy writes the root on first start, so start a feature first.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CRT="$ROOT/.caddy-data/caddy/pki/authorities/local/root.crt"
if [[ ! -f "$CRT" ]]; then
  echo "missing $CRT; start a feature first (e.g. ./scripts/mfe.sh a start feature1)" >&2
  exit 1
fi
case "$(uname -s)" in
  Darwin)
    security add-trusted-cert -r trustRoot -k "$HOME/Library/Keychains/login.keychain-db" "$CRT"
    echo "trusted in login keychain. Restart the browser."
    ;;
  Linux)
    sudo install -m 0644 "$CRT" /usr/local/share/ca-certificates/mfe-caddy-local.crt
    sudo update-ca-certificates
    echo "trusted system-wide. Chrome/Firefox use their own NSS store: import $CRT under Settings > Certificates > Authorities."
    ;;
  *)
    echo "unsupported OS; import $CRT into your trust store manually" >&2
    exit 1
    ;;
esac
