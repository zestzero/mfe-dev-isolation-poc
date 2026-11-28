#!/usr/bin/env bash
# Push .node-version, engines, and .npmrc from templates into the local bare repos.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
while IFS=$'\t' read -r id template _url _name _role; do
  bare="$ROOT/.git-remotes/${id}.git"
  tmp="$(mktemp -d)"
  git -c protocol.file.allow=always clone -q "$bare" "$tmp"
  cp "$ROOT/$template/.node-version" "$ROOT/$template/package.json" "$ROOT/$template/package-lock.json" "$ROOT/$template/vite.config.ts" "$tmp/"
  if [[ -f "$tmp/.npmrc" ]]; then
    git -C "$tmp" rm -q -f .npmrc
  fi
  git -C "$tmp" add .node-version package.json package-lock.json vite.config.ts
  if git -C "$tmp" diff --cached --quiet; then
    echo "unchanged ${id}"
    rm -rf "$tmp"
    continue
  fi
  GIT_AUTHOR_NAME="mfe-poc" \
  GIT_AUTHOR_EMAIL="mfe-poc@localhost" \
  GIT_COMMITTER_NAME="mfe-poc" \
  GIT_COMMITTER_EMAIL="mfe-poc@localhost" \
    git -C "$tmp" commit -q -m "Pin Node in .node-version."
  git -c protocol.file.allow=always -C "$tmp" push -q origin HEAD:main
  sha="$(git -C "$tmp" rev-parse HEAD)"
  echo "updated ${id} ${sha}"
  git -c protocol.file.allow=always -C "$ROOT/apps/${id}" fetch -q origin
  git -C "$ROOT/apps/${id}" checkout -q "$sha"
  rm -rf "$tmp"
done < <(node scripts/generate.mjs --print-apps)
git add apps
if ! git diff --cached --quiet -- apps; then
  git commit -m "Point submodules at their Node version pins." -- apps
fi
while IFS= read -r feature; do
  git -C ".worktrees/${feature}" merge --ff-only main
  git -c protocol.file.allow=always -C ".worktrees/${feature}" submodule update
done < <(node scripts/generate.mjs --list-features)
echo "submodules synced"
