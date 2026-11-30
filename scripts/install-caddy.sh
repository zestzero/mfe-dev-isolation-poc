#!/usr/bin/env bash
# Download the pinned Caddy binary. On Linux, allow it to bind low ports if httpPort/httpsPort are below 1024.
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
case "$(uname -s)" in
  Darwin) os=mac ;;
  Linux) os=linux ;;
  *) echo "unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=amd64 ;;
  *) echo "unsupported arch: $(uname -m)" >&2; exit 1 ;;
esac
url="https://github.com/caddyserver/caddy/releases/download/v${VERSION}/caddy_${VERSION}_${os}_${arch}.tar.gz"
curl -fsSL "$url" -o "$tmp/caddy.tar.gz"
tar -C "$tmp" -xzf "$tmp/caddy.tar.gz" caddy
install -m 0755 "$tmp/caddy" "$DEST"
"$DEST" version
if [[ "$os" == "linux" ]]; then
  if command -v setcap >/dev/null 2>&1 || sudo -n command -v setcap >/dev/null 2>&1; then
    sudo -n setcap cap_net_bind_service=+ep "$DEST" || true
  fi
  getcap "$DEST" || true
fi
