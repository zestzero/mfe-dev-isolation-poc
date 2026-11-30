#!/usr/bin/env bash
# Add one feature worktree. The only hand-maintained input is the name and index;
# this script edits workspace.config.json and regenerates env, Caddy, and compose.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
name="${1:-}"
index="${2:-}"
if [[ -z "$name" || -z "$index" ]]; then
  echo "usage: add-feature.sh <name> <index>" >&2
  exit 2
fi

echo "STEP edit workspace.config.json"
node scripts/features.mjs add "$name" "$index"

echo "STEP create git branch feature/${name}"
if ! git show-ref --verify --quiet "refs/heads/feature/${name}"; then
  git branch "feature/${name}" HEAD
fi

echo "STEP add git worktree .worktrees/${name}"
if [[ ! -d ".worktrees/${name}" ]]; then
  git worktree add ".worktrees/${name}" "feature/${name}"
fi

echo "STEP checkout submodules in the worktree"
git -c protocol.file.allow=always -C ".worktrees/${name}" submodule update --init

echo "STEP npm ci in each app with that app's Node version"
export PATH="${HOME}/.local/bin:${PATH}"
while IFS=$'\t' read -r _id _port _domain _origin dir; do
  if [[ ! -x "$dir/node_modules/.bin/vite" ]]; then
    version="$(tr -d '[:space:]' < "$dir/.node-version")"
    if command -v mise >/dev/null 2>&1; then
      mise exec "node@${version}" -- npm ci --prefix "$dir" --no-audit --no-fund
    else
      npm ci --prefix "$dir" --no-audit --no-fund
    fi
  fi
done < <(node scripts/generate.mjs --list "$name")

echo "STEP regenerate env, Caddyfile, and compose"
node scripts/generate.mjs
echo "added ${name}"
