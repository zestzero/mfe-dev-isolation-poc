#!/usr/bin/env bash
# Install mise and the Node versions declared in workspace.config.json.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="${HOME}/.local/bin:${PATH}"
if ! command -v mise >/dev/null 2>&1; then
  curl -fsSL https://mise.run | sh
  export PATH="${HOME}/.local/bin:${PATH}"
fi
mise --version
while IFS= read -r version; do
  echo "INSTALL node@${version}"
  start="$(date +%s%N)"
  mise install "node@${version}"
  end="$(date +%s%N)"
  echo "INSTALLED node@${version} ms=$(( (end - start) / 1000000 ))"
done < <(node --input-type=module -e '
  import { loadConfig } from "./scripts/lib/plan.mjs";
  const seen = new Set();
  for (const app of loadConfig().apps) {
    if (!seen.has(app.node)) {
      seen.add(app.node);
      console.log(app.node);
    }
  }
')
mise settings set idiomatic_version_file_enable_tools node
echo "mise data $(mise doctor 2>/dev/null | head -n 5 || true)"
