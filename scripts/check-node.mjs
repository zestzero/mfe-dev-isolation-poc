import fs from "node:fs";
import path from "node:path";
import { loadConfig, repoRoot } from "./lib/plan.mjs";

export function readDeclaredNode(dir) {
  const file = path.join(dir, ".node-version");
  if (!fs.existsSync(file)) {
    throw new Error(`missing ${file}`);
  }
  const value = fs.readFileSync(file, "utf8").trim();
  if (!/^\d+\.\d+\.\d+$/.test(value)) {
    throw new Error(`${file} must be a full semver, got ${value}`);
  }
  return value;
}

const root = repoRoot();
const [mode, dir] = process.argv.slice(2);

if (mode === "--agree") {
  const config = loadConfig(root);
  let failed = 0;
  for (const app of config.apps) {
    const declared = readDeclaredNode(path.join(root, app.template));
    if (declared !== app.node) {
      console.error(`${app.id}: .node-version ${declared} != workspace.config.json ${app.node}`);
      failed += 1;
    } else {
      console.log(`${app.id} ${declared}`);
    }
  }
  process.exit(failed === 0 ? 0 : 1);
}

if (mode === "--running") {
  const expected = readDeclaredNode(dir);
  const actual = process.versions.node;
  if (actual !== expected) {
    console.error(
      `refusing to start ${dir}: running Node ${actual}, .node-version requires ${expected}`,
    );
    process.exit(1);
  }
  console.log(`${dir} node ${actual}`);
  process.exit(0);
}

console.error("usage: check-node.mjs --agree | --running <app-dir>");
process.exit(2);
