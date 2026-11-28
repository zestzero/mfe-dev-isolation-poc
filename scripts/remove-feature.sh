#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
name="${1:-}"
if [[ -z "$name" ]]; then
  echo "usage: remove-feature.sh <name>" >&2
  exit 2
fi
if [[ -d ".worktrees/${name}" ]]; then
  bash "$ROOT/scripts/variant-a.sh" stop "$name" || true
  git worktree remove --force ".worktrees/${name}"
fi
if git show-ref --verify --quiet "refs/heads/feature/${name}"; then
  git branch -D "feature/${name}"
fi
node scripts/features.mjs remove "$name"
node scripts/generate.mjs
echo "removed ${name}"
