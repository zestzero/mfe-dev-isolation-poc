#!/usr/bin/env bash
# Download the pinned Caddy binary and allow it to bind ports 80 and 443.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VERSION="$(node scripts/generate.mjs --get caddyVersion)"
DEST="$ROOT/bin/caddy"
mkdir -p "$ROOT/bin"
if [[ -x "$DEST" ]] && "$DEST" version 2>/dev/null | grep -q "v${VERSION}"; then
  exit 0
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
url="https://github.com/caddyserver/caddy/releases/download/v${VERSION}/caddy_${VERSION}_linux_amd64.tar.gz"
curl -fsSL "$url" -o "$tmp/caddy.tar.gz"
tar -C "$tmp" -xzf "$tmp/caddy.tar.gz" caddy
install -m 0755 "$tmp/caddy" "$DEST"
"$DEST" version
if command -v setcap >/dev/null 2>&1 || sudo -n command -v setcap >/dev/null 2>&1; then
  sudo -n setcap cap_net_bind_service=+ep "$DEST" || true
fi
getcap "$DEST" || true
