#!/usr/bin/env bash
# Create local bare repos, register them as submodules, and check them out in one worktree per feature.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# A local git config cannot enable the file protocol; a repo must not be able to
# turn that on by itself. These bare repos are created by this script, so the
# command line is the right place for the exception.
git_file() {
  git -c protocol.file.allow=always "$@"
}

seed_app() {
  local id="$1"
  local template="$2"
  local bare="$ROOT/.git-remotes/${id}.git"
  if [[ -d "$bare" ]]; then
    echo "bare repo exists: ${id}"
    return 0
  fi
  if [[ ! -f "$ROOT/$template/package-lock.json" ]]; then
    echo "missing $template/package-lock.json" >&2
    echo "run npm install in $template before setup so the submodule seed is reproducible" >&2
    exit 1
  fi
  mkdir -p "$ROOT/.git-remotes"
  local tmp
  tmp="$(mktemp -d)"
  cp -a "$ROOT/$template/." "$tmp/"
  rm -rf "$tmp/node_modules" "$tmp/dist" "$tmp/.env.local"
  find "$tmp" -type f -exec chmod 644 {} +
  git init -q -b main "$tmp"
  git -C "$tmp" config core.autocrlf false
  git -C "$tmp" add -A
  GIT_AUTHOR_NAME="mfe-poc" \
  GIT_AUTHOR_EMAIL="mfe-poc@localhost" \
  GIT_AUTHOR_DATE="2026-01-01T00:00:00Z" \
  GIT_COMMITTER_NAME="mfe-poc" \
  GIT_COMMITTER_EMAIL="mfe-poc@localhost" \
  GIT_COMMITTER_DATE="2026-01-01T00:00:00Z" \
    git -C "$tmp" commit -q -m "Seed ${id}"
  git init -q --bare -b main "$bare"
  git -C "$tmp" remote add origin "$bare"
  git -C "$tmp" push -q origin HEAD:main
  echo "seeded ${id} $(git --git-dir="$bare" rev-parse HEAD)"
  rm -rf "$tmp"
}

while IFS=$'\t' read -r id template github _role; do
  seed_app "$id" "$template"
  bare="$ROOT/.git-remotes/${id}.git"
  if ! git config -f .gitmodules --get "submodule.${id}.path" >/dev/null 2>&1; then
    git_file submodule add --name "$id" "$bare" "apps/${id}"
  fi
  git config -f .gitmodules "submodule.${id}.url" "$github"
  git config "submodule.${id}.url" "$bare"
done < <(node scripts/generate.mjs --print-apps)

git add -- .gitmodules apps
if ! git diff --cached --quiet -- .gitmodules apps; then
  git commit -m "$(cat <<'EOF'
Add shell and remote submodules.

.gitmodules keeps the example GitHub URLs. Local git config points the same
submodules at the bare repos created by scripts/setup.sh.
EOF
)" -- .gitmodules apps
fi

while IFS= read -r feature; do
  branch="feature/${feature}"
  if ! git show-ref --verify --quiet "refs/heads/${branch}"; then
    git branch "$branch" HEAD
  fi
  if [[ ! -d ".worktrees/${feature}" ]]; then
    git worktree add ".worktrees/${feature}" "$branch"
  fi
  git_file -C ".worktrees/${feature}" submodule update --init
done < <(node scripts/generate.mjs --list-features)

install_app() {
  local dir="$1"
  if [[ -x "$dir/node_modules/.bin/vite" ]]; then
    echo "deps present: ${dir}"
    return 0
  fi
  echo "npm ci ${dir}"
  npm ci --prefix "$dir" --no-audit --no-fund
}

while IFS= read -r feature; do
  while IFS=$'\t' read -r id _port _domain _origin dir; do
    install_app "$dir"
  done < <(node scripts/generate.mjs --list "$feature")
done < <(node scripts/generate.mjs --list-features)

bash "$ROOT/scripts/install-caddy.sh"
node scripts/generate.mjs
echo "setup complete"
