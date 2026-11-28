import { loadConfig, repoRoot, saveConfig } from "./lib/plan.mjs";

const root = repoRoot();
const [action, name, indexText] = process.argv.slice(2);
const config = loadConfig(root);

if (action === "add") {
  const index = Number(indexText);
  if (!/^[a-z][a-z0-9-]*$/.test(name ?? "")) {
    throw new Error("feature name must be a dns label");
  }
  if (!Number.isInteger(index) || index < 1) {
    throw new Error("feature index must be an integer >= 1");
  }
  if (config.features.some((feature) => feature.name === name || feature.index === index)) {
    throw new Error(`feature name or index already used: ${name} ${index}`);
  }
  config.features.push({ name, index });
  saveConfig(root, config);
  console.log(`added ${name} index ${index}`);
} else if (action === "remove") {
  const next = config.features.filter((feature) => feature.name !== name);
  if (next.length === config.features.length) {
    throw new Error(`no feature named ${name}`);
  }
  if (next.length === 0) {
    throw new Error("refusing to remove the last feature");
  }
  config.features = next;
  saveConfig(root, config);
  console.log(`removed ${name}`);
} else {
  console.error("usage: features.mjs add <name> <index> | remove <name>");
  process.exit(1);
}
